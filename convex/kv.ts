// Small key-value state: login throttling, the connected X account's sealed OAuth tokens, PKCE state for a sign-in in
// progress, agent/publisher check-ins. Sealing and unsealing happens on the Next.js server (SESSION_SECRET never
// reaches Convex); Convex only stores the sealed strings.
import { v } from "convex/values";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { mutation, query } from "./_generated/server";
import { kvDoc, kvGet, kvSet, newId, now } from "./lib/db";
import { asServer, runMutation, runQuery } from "./lib/effect/run";
import { read, write } from "./lib/effect/services";
import { fieldOf, isJsonObject, jsonOf, numberOf, recordOf, textOf } from "./lib/json";
import type { Json, JsonObject } from "./lib/json";

export const TOKEN_KEY = "x_oauth";
const PKCE_PREFIX = "x_pkce:";
const PKCE_TTL_MS = 10 * 60_000;
const LEASE_MS = 30_000;

/** A stored value as JSON; a value that is not JSON (never written by this app) reads as null. */
const storedJson = (value: Json | undefined): Json => value ?? null;

/** The stored token row's value as an object, or undefined when nothing usable is stored. */
const tokenValue = (value: Json | undefined) => (isJsonObject(value) ? value : undefined);

/** The fields of each object, later ones winning (like object spread). */
const merged = (...parts: readonly JsonObject[]): JsonObject =>
  Object.fromEntries(parts.flatMap((part) => Object.entries(part)));

/** The token value to store after a refresh: the new tokens, the needs-reconnect mark, or just the released lease. */
const refreshedValue = (
  rest: JsonObject,
  next: Json | undefined,
  reconnect: string | undefined,
): JsonObject => {
  if (Predicate.isTruthy(next)) {
    return merged(rest, recordOf(next));
  }
  if (reconnect !== undefined && reconnect !== "") {
    return merged(rest, { needsReconnect: reconnect.slice(0, 300) });
  }
  return rest;
};

/** The token value without its lease. */
const withoutLease = (stored: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(stored).filter(([key]) => key !== "lease"));

const removeKey = Effect.fn("Kv.remove")(function* (key: string) {
  const row = yield* kvDoc(key);
  if (row === null) {
    return null;
  }
  yield* write((ctx) => ctx.db.delete(row._id));
  return storedJson(jsonOf(row.v));
});

interface RefreshAsk {
  readonly force: boolean;
  readonly marginMs: number;
  readonly staleAccess?: string;
}

const beginTokenRefresh = Effect.fn("Kv.beginRefresh")(function* ({
  force,
  marginMs,
  staleAccess,
}: RefreshAsk) {
  const row = yield* kvDoc(TOKEN_KEY);
  const stored = tokenValue(jsonOf(row?.v));
  if (row === null || stored === undefined) {
    return { state: "missing" as const };
  }
  if (Predicate.isTruthy(stored.needsReconnect)) {
    return { reason: textOf(stored.needsReconnect), state: "reconnect" as const };
  }
  const at = yield* now;
  const fresh = numberOf(stored.expiresAt) - at > marginMs;
  if (fresh && (!force || stored.access !== staleAccess)) {
    return { state: "fresh" as const, stored };
  }
  const until = fieldOf(stored.lease, "until");
  if (Predicate.isNumber(until) && Number.isFinite(until) && until > at) {
    return { state: "wait" as const };
  }
  const token = yield* newId;
  yield* write((ctx) =>
    ctx.db.patch(row._id, { v: merged(stored, { lease: { token, until: at + LEASE_MS } }) }),
  );
  return { lease: token, state: "mine" as const, stored };
});

interface RefreshDone {
  readonly lease: string;
  readonly next: Json | undefined;
  readonly reconnect?: string;
}

const finishTokenRefresh = Effect.fn("Kv.finishRefresh")(function* ({
  lease,
  next,
  reconnect,
}: RefreshDone) {
  const row = yield* kvDoc(TOKEN_KEY);
  const stored = tokenValue(jsonOf(row?.v));
  if (row === null || stored === undefined || fieldOf(stored.lease, "token") !== lease) {
    return false;
  }
  const at = yield* now;
  const value = refreshedValue(withoutLease(stored), next, reconnect);
  yield* write((ctx) => ctx.db.patch(row._id, { at, v: value }));
  return true;
});

const pkceRows = read((ctx) =>
  ctx.db
    .query("kv")
    .withIndex("byK", (q) => q.gte("k", PKCE_PREFIX).lt("k", "x_pkce;"))
    .collect(),
);

const savePendingAuth = Effect.fn("Kv.savePending")(function* (state: string, value: Json) {
  const at = yield* now;
  const old = yield* pkceRows;
  yield* Effect.forEach(
    old.filter((row) => (row.at ?? 0) < at - PKCE_TTL_MS),
    (row) => write((ctx) => ctx.db.delete(row._id)),
    { discard: true },
  );
  yield* kvSet(PKCE_PREFIX + state, value);
});

const takePendingAuth = Effect.fn("Kv.takePending")(function* (state: string) {
  const row = yield* kvDoc(PKCE_PREFIX + state);
  if (row === null) {
    return null;
  }
  yield* write((ctx) => ctx.db.delete(row._id));
  const at = yield* now;
  return (row.at ?? 0) > at - PKCE_TTL_MS ? storedJson(jsonOf(row.v)) : null;
});

export const get = query({
  args: { k: v.string(), secret: v.string() },
  handler: (ctx, { k, secret }) => runQuery(ctx, asServer(secret, kvGet(k))),
});

export const set = mutation({
  args: { k: v.string(), secret: v.string(), v: v.any() },
  handler: (ctx, args) =>
    runMutation(ctx, asServer(args.secret, kvSet(args.k, storedJson(jsonOf(args.v))))),
});

export const remove = mutation({
  args: { k: v.string(), secret: v.string() },
  handler: (ctx, { k, secret }) => runMutation(ctx, asServer(secret, removeKey(k))),
});

/**
 * X refresh tokens are single use, so only one caller may refresh at a time. This takes a 30 s lease on the token row:
 * - `fresh`: the stored token is usable (someone else refreshed while we waited); use it.
 * - `mine`: refresh now with `stored.refresh`, then call finishRefresh with the same lease.
 * - `wait`: another run holds the lease; poll again shortly.
 * `staleAccess` is the sealed access token the caller saw rejected (after an X 401), so a token equal to it is not fresh.
 */
export const beginRefresh = mutation({
  args: {
    force: v.boolean(),
    marginMs: v.number(),
    secret: v.string(),
    staleAccess: v.optional(v.string()),
  },
  handler: (ctx, { secret, ...ask }) => runMutation(ctx, asServer(secret, beginTokenRefresh(ask))),
});

/** Write the refreshed tokens (or the needs-reconnect mark) if the lease is still ours; always releases the lease. */
export const finishRefresh = mutation({
  args: {
    lease: v.string(),
    next: v.optional(v.any()),
    reconnect: v.optional(v.string()),
    secret: v.string(),
  },
  handler: (ctx, { lease, next, reconnect, secret }) =>
    runMutation(
      ctx,
      asServer(
        secret,
        finishTokenRefresh(
          reconnect === undefined
            ? { lease, next: jsonOf(next) }
            : { lease, next: jsonOf(next), reconnect },
        ),
      ),
    ),
});

export const savePending = mutation({
  args: { secret: v.string(), state: v.string(), value: v.any() },
  handler: (ctx, { secret, state, value }) =>
    runMutation(ctx, asServer(secret, savePendingAuth(state, storedJson(jsonOf(value))))),
});

/** Takes (and deletes) the pending authorization for this state, if it is under 10 minutes old. */
export const takePending = mutation({
  args: { secret: v.string(), state: v.string() },
  handler: (ctx, { secret, state }) => runMutation(ctx, asServer(secret, takePendingAuth(state))),
});
