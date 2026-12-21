// Signed agent webhooks. Owner interactions write a webhookDeliveries row (convex/lib/events.ts) and schedule
// `deliver` right away. Each delivery POSTs the JSON payload to AGENT_WEBHOOK_URL with
//   Content-Type: application/json
//   X-Swipe-Feed-Event: <event>
//   X-Swipe-Feed-Delivery: <delivery id>
//   X-Swipe-Feed-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(AGENT_WEBHOOK_SECRET, `${t}.${rawBody}`)>
// A non-2xx answer or a network error is retried with backoff; every attempt's outcome is stored on the row, so a
// failure is visible (GET /api/agent/webhooks) and never silently lost. AGENT_WEBHOOK_URL defaults to Stefan's CMO
// agent automation; an explicit value overrides it. Without AGENT_WEBHOOK_SECRET the delivery is marked `skipped`
// with the reason: nothing is ever sent unsigned.
import { v } from "convex/values";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Pull from "effect/Pull";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { filled, iso, now } from "./lib/db";
import { asResult, asServer, runAction, runMutation, runQuery } from "./lib/effect/run";
import { act, read, write } from "./lib/effect/services";
import type { Runner } from "./lib/effect/services";
import { DeliveryFailed, DeliverySkipped, refuse } from "./lib/errors";
import { scheduleDelivery } from "./lib/events";
import { jsonOf } from "./lib/json";

/** Waits before attempts 2..7. Seven attempts over roughly 2 h 45 min, then the row is marked failed. */
export const BACKOFF_MS = [10_000, 30_000, 120_000, 600_000, 1_800_000, 7_200_000] as const;

/** The retry policy: after the n-th failed attempt wait BACKOFF_MS[n - 1]; after the 7th, stop. */
export const backoff = Schedule.forever.pipe(
  Schedule.modifyDelay(({ attempt }) =>
    Effect.succeed(Duration.millis(BACKOFF_MS[attempt - 1] ?? 0)),
  ),
  Schedule.upTo({ times: BACKOFF_MS.length }),
);

/** How long to wait after `attempts` failed attempts, or none when the policy gives up. */
export const nextDelay = Effect.fn("Webhooks.nextDelay")(function* (attempts: number) {
  const step = yield* Schedule.toStep(backoff);
  let delay = Option.none<number>();
  for (let index = 0; index < attempts; index += 1) {
    delay = yield* step(0, null).pipe(
      Effect.map(([, wait]) => Option.some(Duration.toMillis(wait))),
      Pull.catchDone(() => Effect.succeed(Option.none<number>())),
    );
  }
  return delay;
});

const TIMEOUT = Duration.seconds(15);
const STUCK_MS = 5 * 60_000;

/** Where events go when AGENT_WEBHOOK_URL is not set: the CMO agent's Cursor automation webhook. Not a secret. */
export const DEFAULT_AGENT_WEBHOOK_URL =
  "https://api2.cursor.sh/automations/webhook/1f9929fd-04dc-59cc-917a-3786b139cbe4";

const HTTPS_URL = /^https:\/\/\S+$/u;
const LOCAL_URL = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//u;

interface Target {
  readonly secret: Redacted.Redacted;
  readonly url: string;
}

/** The delivery target from the Convex environment, or why the delivery is skipped. */
const target = Effect.gen(function* () {
  const configured = yield* Config.String("AGENT_WEBHOOK_URL").pipe(
    Config.withDefault(""),
    Effect.orDie,
  );
  const url = configured.trim() === "" ? DEFAULT_AGENT_WEBHOOK_URL : configured.trim();
  if (!HTTPS_URL.test(url) && !LOCAL_URL.test(url)) {
    return yield* new DeliverySkipped({ message: "AGENT_WEBHOOK_URL must be an https:// URL" });
  }
  const secret = yield* Config.Redacted("AGENT_WEBHOOK_SECRET").pipe(
    Config.withDefault(Redacted.make("")),
    Effect.orDie,
  );
  if (Redacted.value(secret) === "") {
    return yield* new DeliverySkipped({ message: "AGENT_WEBHOOK_SECRET is not set" });
  }
  return { secret, url } satisfies Target;
});

const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Stripe-style signature header value for one delivery. */
export const signature = Effect.fn("Webhooks.signature")(function* (
  secret: Redacted.Redacted,
  timestamp: number,
  rawBody: string,
) {
  const mac = yield* Effect.promise(async () => {
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(Redacted.value(secret)),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    );
    return await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${rawBody}`));
  });
  return `t=${timestamp},v1=${hex(mac)}`;
});

type Delivery = Doc<"webhookDeliveries">;

/** What one attempt came to, as `record` stores it. */
interface Outcome {
  readonly error?: string;
  readonly outcome: "delivered" | "retry" | "skipped";
  readonly responseStatus?: number;
}

/** The message of whatever fetch rejected with. */
const failureText = (cause: Error | string) => (Predicate.isString(cause) ? cause : cause.message);

/** One signed POST of the delivery's payload; a non-2xx answer, a network error or a timeout is DeliveryFailed. */
const post = Effect.fn("Webhooks.post")(function* (row: Delivery, to: Target) {
  const rawBody = JSON.stringify(jsonOf(row.payload) ?? null);
  const timestamp = Math.floor((yield* now) / 1000);
  const signed = yield* signature(to.secret, timestamp, rawBody);
  const response = yield* Effect.tryPromise({
    catch: (cause) =>
      new DeliveryFailed({
        message: failureText(Predicate.isError(cause) ? cause : "fetch failed").slice(0, 300),
      }),
    try: (signal) =>
      fetch(to.url, {
        body: rawBody,
        headers: {
          "content-type": "application/json",
          "user-agent": "swipe-feed-webhooks/1",
          "x-swipe-feed-delivery": row._id,
          "x-swipe-feed-event": row.event,
          "x-swipe-feed-signature": signed,
        },
        method: "POST",
        signal,
      }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: TIMEOUT,
      orElse: () =>
        Effect.fail(new DeliveryFailed({ message: "The operation was aborted due to timeout" })),
    }),
  );
  if (response.ok) {
    return response.status;
  }
  const text = yield* Effect.tryPromise(() => response.text()).pipe(Effect.orElseSucceed(() => ""));
  const excerpt = text.slice(0, 200);
  return yield* new DeliveryFailed({
    message: `HTTP ${response.status}${excerpt === "" ? "" : `: ${excerpt}`}`,
    responseStatus: response.status,
  });
});

/** A failed attempt, to be retried by the backoff policy. */
const retryOutcome = ({ message, responseStatus }: DeliveryFailed): Outcome =>
  responseStatus === undefined
    ? { error: message, outcome: "retry" }
    : { error: message, outcome: "retry", responseStatus };

/** The row as the delivery action sees it (typed here, so `internal` stays out of the action's inferred type). */
const loadRow = (id: Id<"webhookDeliveries">): Effect.Effect<Delivery | null, never, Runner> =>
  act((ctx) => ctx.runQuery(internal.webhooks.load, { id }));

const recordOutcome = (
  id: Id<"webhookDeliveries">,
  outcome: Outcome,
): Effect.Effect<void, never, Runner> =>
  act((ctx) => ctx.runMutation(internal.webhooks.record, { id, ...outcome }));

/** Sends one pending delivery and records what happened. */
const deliverOne = Effect.fn("Webhooks.deliver")(function* (id: Id<"webhookDeliveries">) {
  const row = yield* loadRow(id);
  if (row?.status !== "pending") {
    return;
  }
  const outcome = yield* Effect.flatMap(target, (to) => post(row, to)).pipe(
    Effect.map((responseStatus): Outcome => ({ outcome: "delivered", responseStatus })),
    Effect.catchTags({
      DeliveryFailed: (failure) =>
        Effect.as(
          Effect.logWarning("agent webhook failed").pipe(
            Effect.annotateLogs({ attempt: row.attempts + 1, error: failure.message }),
          ),
          retryOutcome(failure),
        ),
      DeliverySkipped: (skipped) =>
        Effect.as(Effect.logInfo(`agent webhook skipped: ${skipped.message}`), {
          error: skipped.message,
          outcome: "skipped",
        } satisfies Outcome),
    }),
    Effect.annotateLogs({ delivery: id, event: row.event }),
  );
  yield* recordOutcome(id, outcome);
});

/** Stores an attempt's outcome on a still-pending row and schedules the next attempt from the backoff policy. */
const recordAttempt = Effect.fn("Webhooks.record")(function* (
  id: Id<"webhookDeliveries">,
  { error, outcome, responseStatus }: Outcome,
) {
  const row = yield* read((ctx) => ctx.db.get(id));
  if (row?.status !== "pending") {
    return;
  }
  const at = yield* now;
  const base = { lastError: error ?? null, responseStatus: responseStatus ?? null, updatedAt: at };
  if (outcome === "delivered") {
    yield* write((ctx) =>
      ctx.db.patch(id, {
        ...base,
        attempts: row.attempts + 1,
        deliveredAt: at,
        nextAttemptAt: null,
        status: "delivered",
      }),
    );
    return;
  }
  if (outcome === "skipped") {
    yield* write((ctx) => ctx.db.patch(id, { ...base, nextAttemptAt: null, status: "skipped" }));
    return;
  }
  const attempts = row.attempts + 1;
  const wait = yield* nextDelay(attempts);
  if (Option.isNone(wait)) {
    yield* write((ctx) =>
      ctx.db.patch(id, { ...base, attempts, nextAttemptAt: null, status: "failed" }),
    );
    return;
  }
  yield* write((ctx) => ctx.db.patch(id, { ...base, attempts, nextAttemptAt: at + wait.value }));
  yield* scheduleDelivery(id, wait.value);
});

/** Cron backstop: a pending delivery whose action never ran (deploy, crash) is scheduled again. */
const sweepStuck = Effect.gen(function* () {
  const at = yield* now;
  const due = yield* read((ctx) =>
    ctx.db
      .query("webhookDeliveries")
      .withIndex("byStatus", (q) => q.eq("status", "pending").lt("nextAttemptAt", at - STUCK_MS))
      .take(50),
  );
  yield* Effect.forEach(
    due,
    (row) =>
      Effect.andThen(
        write((ctx) => ctx.db.patch(row._id, { nextAttemptAt: at, updatedAt: at })),
        scheduleDelivery(row._id),
      ),
    { discard: true },
  );
  return due.length;
});

const deliveryOut = (row: Delivery) => ({
  attempts: row.attempts,
  createdAt: iso(row.createdAt),
  deliveredAt: iso(row.deliveredAt),
  event: row.event,
  id: row._id,
  lastError: row.lastError ?? null,
  nextAttemptAt: iso(row.nextAttemptAt),
  payload: jsonOf(row.payload) ?? null,
  requestId: row.requestId ?? null,
  responseStatus: row.responseStatus ?? null,
  status: row.status,
});

const listDeliveries = Effect.fn("Webhooks.list")(function* (
  limit: number,
  status: string | undefined,
) {
  const rows = yield* read((ctx) =>
    filled(status)
      ? ctx.db
          .query("webhookDeliveries")
          .withIndex("byStatus", (q) => q.eq("status", status))
          .order("desc")
          .take(limit)
      : ctx.db.query("webhookDeliveries").withIndex("byCreated").order("desc").take(limit),
  );
  return { deliveries: rows.map(deliveryOut) };
});

const redeliverOne = Effect.fn("Webhooks.redeliver")(function* (id: string) {
  const row = yield* read(async (ctx) => {
    const deliveryId = ctx.db.normalizeId("webhookDeliveries", id);
    return deliveryId === null ? null : await ctx.db.get(deliveryId);
  });
  if (row === null) {
    return yield* refuse("unknown delivery", 404);
  }
  if (row.status === "pending") {
    return yield* refuse("already pending", 409);
  }
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.patch(row._id, {
      attempts: 0,
      lastError: null,
      nextAttemptAt: at,
      status: "pending",
      updatedAt: at,
    }),
  );
  yield* scheduleDelivery(row._id);
  return { ok: true as const };
});

export const load = internalQuery({
  args: { id: v.id("webhookDeliveries") },
  handler: (ctx, { id }) =>
    runQuery(
      ctx,
      read((reader) => reader.db.get(id)),
    ),
});

export const record = internalMutation({
  args: {
    error: v.optional(v.string()),
    id: v.id("webhookDeliveries"),
    outcome: v.union(v.literal("delivered"), v.literal("retry"), v.literal("skipped")),
    responseStatus: v.optional(v.number()),
  },
  handler: (ctx, { id, ...outcome }) => runMutation(ctx, recordAttempt(id, outcome)),
});

export const deliver = internalAction({
  args: { id: v.id("webhookDeliveries") },
  handler: (ctx, { id }) => runAction(ctx, deliverOne(id)),
});

export const sweep = internalMutation({
  args: {},
  handler: (ctx) => runMutation(ctx, sweepStuck),
});

/** GET /api/agent/webhooks?status=pending|delivered|failed|skipped: recent deliveries, newest first. */
export const list = query({
  args: { limit: v.number(), secret: v.string(), status: v.optional(v.string()) },
  handler: (ctx, { limit, secret, status }) =>
    runQuery(ctx, asServer(secret, listDeliveries(limit, status))),
});

/** POST /api/agent/webhooks/redeliver {id}: send a failed or skipped delivery again (after fixing the URL or secret). */
export const redeliver = mutation({
  args: { id: v.string(), secret: v.string() },
  handler: (ctx, { id, secret }) => runMutation(ctx, asServer(secret, asResult(redeliverOne(id)))),
});
