// Small key-value state: login throttling, the connected X account's sealed OAuth tokens, PKCE state for a sign-in in
// progress, agent/publisher check-ins. Sealing and unsealing happens on the Next.js server (SESSION_SECRET never
// reaches Convex); Convex only stores the sealed strings.
import { v } from "convex/values";
import { field, isNumber, isRecord, record } from "../src/lib/json";
import type { Json, JsonRecord } from "../src/lib/json";
import { kvDoc, kvGet, kvSet } from "./lib/db";
import { serverMutation, serverQuery } from "./lib/server";

export const TOKEN_KEY = "x_oauth";
const PKCE_PREFIX = "x_pkce:";
const PKCE_TTL_MS = 10 * 60_000;
const LEASE_MS = 30_000;

/** The stored token row's value as an object, or undefined when nothing usable is stored. */
const tokenValue = (value: Json | undefined) => (isRecord(value) ? value : undefined);

/** The token value to store after a refresh: the new tokens, the needs-reconnect mark, or just the released lease. */
const refreshedValue = (
  rest: JsonRecord,
  next: Json | undefined,
  reconnect: string | undefined,
): JsonRecord => {
  if (next) {
    return { ...rest, ...record(next) };
  }
  if (reconnect) {
    return { ...rest, needsReconnect: reconnect.slice(0, 300) };
  }
  return rest;
};

export const get = serverQuery({
  args: { k: v.string() },
  handler: (ctx, { k }) => kvGet(ctx, k),
});

export const set = serverMutation({
  args: { k: v.string(), v: v.any() },
  handler: async (ctx, args) => {
    await kvSet(ctx, args.k, args.v);
  },
});

export const remove = serverMutation({
  args: { k: v.string() },
  handler: async (ctx, { k }) => {
    const row = await kvDoc(ctx, k);
    if (!row) {
      return null;
    }
    await ctx.db.delete(row._id);
    return row.v;
  },
});

/**
 * X refresh tokens are single use, so only one caller may refresh at a time. This takes a 30 s lease on the token row:
 * - `fresh`: the stored token is usable (someone else refreshed while we waited); use it.
 * - `mine`: refresh now with `stored.refresh`, then call finishRefresh with the same lease.
 * - `wait`: another run holds the lease; poll again shortly.
 * `staleAccess` is the sealed access token the caller saw rejected (after an X 401), so a token equal to it is not fresh.
 */
export const beginRefresh = serverMutation({
  args: { force: v.boolean(), marginMs: v.number(), staleAccess: v.optional(v.string()) },
  handler: async (ctx, { force, marginMs, staleAccess }) => {
    const row = await kvDoc(ctx, TOKEN_KEY);
    const stored = tokenValue(row?.v);
    if (!row || !stored) {
      return { state: "missing" as const };
    }
    if (stored.needsReconnect) {
      return { reason: String(stored.needsReconnect), state: "reconnect" as const };
    }
    const now = Date.now();
    const fresh = Number(stored.expiresAt) - now > marginMs;
    if (fresh && (!force || stored.access !== staleAccess)) {
      return { state: "fresh" as const, stored };
    }
    const until = field(stored.lease, "until");
    if (isNumber(until) && until > now) {
      return { state: "wait" as const };
    }
    const token = crypto.randomUUID();
    await ctx.db.patch(row._id, { v: { ...stored, lease: { token, until: now + LEASE_MS } } });
    return { lease: token, state: "mine" as const, stored };
  },
});

/** Write the refreshed tokens (or the needs-reconnect mark) if the lease is still ours; always releases the lease. */
export const finishRefresh = serverMutation({
  args: { lease: v.string(), next: v.optional(v.any()), reconnect: v.optional(v.string()) },
  handler: async (ctx, { lease, next, reconnect }) => {
    const row = await kvDoc(ctx, TOKEN_KEY);
    const stored = tokenValue(row?.v);
    if (!row || !stored || field(stored.lease, "token") !== lease) {
      return false;
    }
    const { lease: _released, ...rest } = stored;
    await ctx.db.patch(row._id, { at: Date.now(), v: refreshedValue(rest, next, reconnect) });
    return true;
  },
});

export const savePending = serverMutation({
  args: { state: v.string(), value: v.any() },
  handler: async (ctx, { state, value }) => {
    const old = await ctx.db
      .query("kv")
      .withIndex("byK", (q) => q.gte("k", PKCE_PREFIX).lt("k", "x_pkce;"))
      .collect();
    const expired = old.filter((row) => (row.at ?? 0) < Date.now() - PKCE_TTL_MS);
    await Promise.all(expired.map((row) => ctx.db.delete(row._id)));
    await kvSet(ctx, PKCE_PREFIX + state, value);
  },
});

/** Takes (and deletes) the pending authorization for this state, if it is under 10 minutes old. */
export const takePending = serverMutation({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const row = await kvDoc(ctx, PKCE_PREFIX + state);
    if (!row) {
      return null;
    }
    await ctx.db.delete(row._id);
    return (row.at ?? 0) > Date.now() - PKCE_TTL_MS ? row.v : null;
  },
});
