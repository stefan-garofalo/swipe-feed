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
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { iso } from "./lib/db";
import { serverMutation, serverQuery } from "./lib/server";

/** Waits before attempts 2..7. Seven attempts over roughly 2 h 45 min, then the row is marked failed. */
export const BACKOFF_MS = [10_000, 30_000, 120_000, 600_000, 1_800_000, 7_200_000];
const TIMEOUT_MS = 15_000;
const STUCK_MS = 5 * 60_000;

const encoder = new TextEncoder();

const hex = (bytes: ArrayBuffer) =>
  [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Stripe-style signature header value for one delivery. */
export const signature = async (secret: string, timestamp: number, rawBody: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}.${rawBody}`));
  return `t=${timestamp},v1=${hex(mac)}`;
};

/** Where events go when AGENT_WEBHOOK_URL is not set: the CMO agent's Cursor automation webhook. Not a secret. */
export const DEFAULT_AGENT_WEBHOOK_URL =
  "https://api2.cursor.sh/automations/webhook/1f9929fd-04dc-59cc-917a-3786b139cbe4";

const targetUrl = () => {
  const url = (process.env.AGENT_WEBHOOK_URL ?? "").trim() || DEFAULT_AGENT_WEBHOOK_URL;
  if (
    !/^https:\/\/\S+$/u.test(url) &&
    !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//u.test(url)
  ) {
    return { error: "AGENT_WEBHOOK_URL must be an https:// URL" };
  }
  const secret = process.env.AGENT_WEBHOOK_SECRET ?? "";
  if (!secret) {
    return { error: "AGENT_WEBHOOK_SECRET is not set" };
  }
  return { secret, url };
};

export const load = internalQuery({
  args: { id: v.id("webhookDeliveries") },
  handler: (ctx, { id }) => ctx.db.get(id),
});

export const record = internalMutation({
  args: {
    error: v.optional(v.string()),
    id: v.id("webhookDeliveries"),
    outcome: v.union(v.literal("delivered"), v.literal("retry"), v.literal("skipped")),
    responseStatus: v.optional(v.number()),
  },
  handler: async (ctx, { error, id, outcome, responseStatus }) => {
    const row = await ctx.db.get(id);
    if (!row || row.status !== "pending") {
      return;
    }
    const now = Date.now();
    const base = {
      lastError: error ?? null,
      responseStatus: responseStatus ?? null,
      updatedAt: now,
    };
    if (outcome === "delivered") {
      await ctx.db.patch(id, {
        ...base,
        attempts: row.attempts + 1,
        deliveredAt: now,
        nextAttemptAt: null,
        status: "delivered",
      });
      return;
    }
    if (outcome === "skipped") {
      await ctx.db.patch(id, { ...base, nextAttemptAt: null, status: "skipped" });
      return;
    }
    const attempts = row.attempts + 1;
    const wait = BACKOFF_MS[attempts - 1];
    if (wait === undefined) {
      await ctx.db.patch(id, { ...base, attempts, nextAttemptAt: null, status: "failed" });
      return;
    }
    await ctx.db.patch(id, { ...base, attempts, nextAttemptAt: now + wait });
    await ctx.scheduler.runAfter(wait, internal.webhooks.deliver, { id });
  },
});

/** The text of anything thrown: its `message` when it has one, else the value itself. */
const errorText = (cause: unknown) => {
  // new Object() boxes primitives and turns null into an empty object, so only real objects can carry a message.
  const box = new Object(cause);
  return String("message" in box ? (box.message ?? cause) : cause);
};

const attempt = async (
  row: { _id: Id<"webhookDeliveries">; event: string; payload: unknown },
  target: { secret: string; url: string },
) => {
  const rawBody = JSON.stringify(row.payload);
  const timestamp = Math.floor(Date.now() / 1000);
  try {
    const response = await fetch(target.url, {
      body: rawBody,
      headers: {
        "content-type": "application/json",
        "user-agent": "swipe-feed-webhooks/1",
        "x-swipe-feed-delivery": row._id,
        "x-swipe-feed-event": row.event,
        "x-swipe-feed-signature": await signature(target.secret, timestamp, rawBody),
      },
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) {
      return { outcome: "delivered" as const, responseStatus: response.status };
    }
    const body = await response.text().catch(() => "");
    const text = body.slice(0, 200);
    return {
      error: `HTTP ${response.status}${text ? `: ${text}` : ""}`,
      outcome: "retry" as const,
      responseStatus: response.status,
    };
  } catch (error) {
    return {
      error: errorText(error).slice(0, 300),
      outcome: "retry" as const,
    };
  }
};

export const deliver = internalAction({
  args: { id: v.id("webhookDeliveries") },
  handler: async (ctx, { id }) => {
    const row = await ctx.runQuery(internal.webhooks.load, { id });
    if (row?.status !== "pending") {
      return;
    }
    const target = targetUrl();
    if ("error" in target) {
      console.log(
        JSON.stringify({
          delivery: id,
          event: row.event,
          msg: `agent webhook skipped: ${target.error}`,
        }),
      );
      await ctx.runMutation(internal.webhooks.record, {
        error: target.error,
        id,
        outcome: "skipped",
      });
      return;
    }
    const result = await attempt(row, target);
    if (result.outcome === "retry") {
      console.warn(
        JSON.stringify({
          attempt: row.attempts + 1,
          delivery: id,
          error: result.error,
          event: row.event,
          msg: "agent webhook failed",
        }),
      );
    }
    await ctx.runMutation(internal.webhooks.record, { id, ...result });
  },
});

/** Cron backstop: a pending delivery whose action never ran (deploy, crash) is scheduled again. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const due = await ctx.db
      .query("webhookDeliveries")
      .withIndex("byStatus", (q) =>
        q.eq("status", "pending").lt("nextAttemptAt", Date.now() - STUCK_MS),
      )
      .take(50);
    await Promise.all(
      due.map(async (row) => {
        await ctx.db.patch(row._id, { nextAttemptAt: Date.now(), updatedAt: Date.now() });
        await ctx.scheduler.runAfter(0, internal.webhooks.deliver, { id: row._id });
      }),
    );
    return due.length;
  },
});

const deliveryOut = (row: {
  _id: string;
  attempts: number;
  createdAt: number;
  deliveredAt?: number | null;
  event: string;
  lastError?: string | null;
  nextAttemptAt?: number | null;
  payload: unknown;
  requestId?: string | null;
  responseStatus?: number | null;
  status: string;
}) => ({
  attempts: row.attempts,
  createdAt: iso(row.createdAt),
  deliveredAt: iso(row.deliveredAt),
  event: row.event,
  id: row._id,
  lastError: row.lastError ?? null,
  nextAttemptAt: iso(row.nextAttemptAt),
  payload: row.payload,
  requestId: row.requestId ?? null,
  responseStatus: row.responseStatus ?? null,
  status: row.status,
});

/** GET /api/agent/webhooks?status=pending|delivered|failed|skipped: recent deliveries, newest first. */
export const list = serverQuery({
  args: { limit: v.number(), status: v.optional(v.string()) },
  handler: async (ctx, { limit, status }) => {
    const rows = status
      ? await ctx.db
          .query("webhookDeliveries")
          .withIndex("byStatus", (q) => q.eq("status", status))
          .order("desc")
          .take(limit)
      : await ctx.db.query("webhookDeliveries").withIndex("byCreated").order("desc").take(limit);
    return { deliveries: rows.map(deliveryOut) };
  },
});

/** POST /api/agent/webhooks/redeliver {id}: send a failed or skipped delivery again (after fixing the URL or secret). */
export const redeliver = serverMutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const deliveryId = ctx.db.normalizeId("webhookDeliveries", id);
    const row = deliveryId ? await ctx.db.get(deliveryId) : null;
    if (!row || !deliveryId) {
      return { error: "unknown delivery", status: 404 };
    }
    if (row.status === "pending") {
      return { error: "already pending", status: 409 };
    }
    await ctx.db.patch(deliveryId, {
      attempts: 0,
      lastError: null,
      nextAttemptAt: Date.now(),
      status: "pending",
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.webhooks.deliver, { id: deliveryId });
    return { ok: true as const };
  },
});
