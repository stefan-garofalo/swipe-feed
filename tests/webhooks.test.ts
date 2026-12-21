import { createHmac } from "node:crypto";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { jsonOf, recordOf } from "../convex/lib/json";
import { BACKOFF_MS, nextDelay } from "../convex/webhooks";
import { SERVER_SECRET } from "./support/app";
import {
  cfg,
  decide,
  deliveries,
  HOOK_SECRET,
  HOOK_URL,
  runScheduled,
  fakeHook,
} from "./support/webhooks";

process.env.AGENT_WEBHOOK_URL = HOOK_URL;
process.env.AGENT_WEBHOOK_SECRET = HOOK_SECRET;

const hook = fakeHook();

/** Posts an approved request the way the publisher does: claim, commit, send, finish. */
const publish = async (requestId: string) => {
  const { t } = hook;
  const secret = SERVER_SECRET;
  await t.mutation(api.publisher.claim, { id: requestId, secret, token: "run-1" });
  const go = await t.mutation(api.publisher.commit, {
    dry: false,
    hash: "h1",
    label: "Posting to X",
    num: 1,
    partIndex: 0,
    requestId,
    secret,
    token: "run-1",
  });
  expect(go).toBe("go");
  const url = "https://x.com/stefangarofalo/status/1";
  await t.mutation(api.publisher.sent, { partIndex: 0, requestId, secret, tweetId: "1", url });
  await t.mutation(api.publisher.finish, {
    cfg,
    id: requestId,
    result: "Posted",
    secret,
    tweetId: "1",
    url,
  });
};

describe("signed agent webhooks", () => {
  it("regeneration_requested goes out right away, Stripe-style signed", async () => {
    const edit = await decide(hook.t, { action: "edit", id: "p1", note: "make it a diagram" });
    await runScheduled(hook.t);
    expect(hook.sent).toHaveLength(1);
    const [sent] = hook.sent;
    const payload: unknown = JSON.parse(sent?.body ?? "{}");
    expect(payload).toMatchObject({
      appUrl: "https://feed.example.com",
      event: "regeneration_requested",
      note: "make it a diagram",
      pieceId: "p1",
      requestId: "requestId" in edit ? edit.requestId : "missing",
      slug: "p1",
      status: "queued",
      title: "Piece 1",
    });
    const [stamp, v1] = (sent?.headers.get("x-swipe-feed-signature") ?? "").split(",");
    const timestamp = stamp?.replace("t=", "");
    const expected = createHmac("sha256", HOOK_SECRET)
      .update(`${timestamp}.${sent?.body}`)
      .digest("hex");
    expect(v1).toBe(`v1=${expected}`);
    const [row] = await deliveries(hook.t);
    expect({
      contentType: sent?.headers.get("content-type"),
      delivery: sent?.headers.get("x-swipe-feed-delivery"),
      event: sent?.headers.get("x-swipe-feed-event"),
      url: sent?.url,
    }).toStrictEqual({
      contentType: "application/json",
      delivery: row?._id,
      event: "regeneration_requested",
      url: HOOK_URL,
    });
  });

  it("piece_rejected carries the optional reason, piece_approved and piece_posted follow the post", async () => {
    const { t } = hook;
    await decide(t, { action: "pass", id: "p2" });
    await t.mutation(api.rejections.save, {
      body: { itemId: "p2", reason: "too salesy" },
      cfg,
      secret: SERVER_SECRET,
    });
    const post = await decide(t, { action: "post", caption: "Going out", id: "p1", when: "now" });
    const requestId = ("requestId" in post ? post.requestId : undefined) ?? "missing";
    await t.run(async (ctx) => {
      // The undo hold is over.
      const row = await ctx.db
        .query("requests")
        .withIndex("byId", (q) => q.eq("id", requestId))
        .unique();
      if (row !== null) {
        await ctx.db.patch(row._id, { runAt: Date.now() });
      }
    });
    await publish(requestId);
    await runScheduled(t);
    const rows = await deliveries(t);
    expect(hook.sent).toHaveLength(4);
    expect(rows.every((row) => row.status === "delivered")).toBeTruthy();
    const events = rows.map((row) => {
      const payload = recordOf(jsonOf(row.payload));
      return [payload.event, payload.reason ?? payload.status];
    });
    expect(events).toStrictEqual([
      ["piece_rejected", "open"],
      ["piece_rejected", "too salesy"],
      ["piece_approved", "queued"],
      ["piece_posted", "posted"],
    ]);
    expect(rows[2]?.requestId).toBe(requestId);
    expect(rows[3]?.payload).toMatchObject({ url: "https://x.com/stefangarofalo/status/1" });
  });

  it("retries a non-2xx answer with backoff and records the error, then gives up", async () => {
    hook.answer = () => Promise.resolve(new Response("nope", { status: 502 }));
    await decide(hook.t, { action: "edit", id: "p1", note: "again" });
    await runScheduled(hook.t);
    const [row] = await deliveries(hook.t);
    expect(hook.sent).toHaveLength(7);
    expect(row).toMatchObject({
      attempts: 7,
      lastError: "HTTP 502: nope",
      nextAttemptAt: null,
      responseStatus: 502,
      status: "failed",
    });
  });

  it("waits the backoff delays between attempts", async () => {
    hook.answer = () => Promise.resolve(new Response("nope", { status: 503 }));
    await decide(hook.t, { action: "edit", id: "p1", note: "again" });
    const start = Date.now();
    await runScheduled(hook.t);
    const waited = Date.now() - start;
    const backoff = BACKOFF_MS.reduce((sum, wait) => sum + wait, 0);
    // Each attempt takes a moment of its own on top of the waits.
    expect(waited).toBeGreaterThanOrEqual(backoff);
    expect(waited).toBeLessThan(backoff + 1000);
  });

  it("recovers on a later attempt", async () => {
    let calls = 0;
    hook.answer = () => {
      calls += 1;
      return Promise.resolve(
        calls < 3 ? new Response("down", { status: 500 }) : new Response(null, { status: 204 }),
      );
    };
    await decide(hook.t, { action: "edit", id: "p1", note: "again" });
    await runScheduled(hook.t);
    const [row] = await deliveries(hook.t);
    expect(row).toMatchObject({
      attempts: 3,
      lastError: null,
      responseStatus: 204,
      status: "delivered",
    });
  });

  it("retries a network error and records its message", async () => {
    let calls = 0;
    hook.answer = () => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new TypeError("fetch failed"))
        : Promise.resolve(new Response("ok", { status: 200 }));
    };
    await decide(hook.t, { action: "pass", id: "p2" });
    // Only the first attempt: the retry it schedules waits for the next timer run.
    vi.runOnlyPendingTimers();
    await hook.t.finishInProgressScheduledFunctions();
    const [failed] = await deliveries(hook.t);
    expect(failed).toMatchObject({
      attempts: 1,
      lastError: "fetch failed",
      responseStatus: null,
      status: "pending",
    });
    await runScheduled(hook.t);
    const [row] = await deliveries(hook.t);
    expect(row).toMatchObject({ attempts: 2, status: "delivered" });
  });

  it("the sweep reschedules a delivery whose action never ran", async () => {
    await hook.t.run(async (ctx) => {
      await ctx.db.insert("webhookDeliveries", {
        attempts: 0,
        createdAt: Date.now() - 3_600_000,
        event: "piece_rejected",
        nextAttemptAt: Date.now() - 3_600_000,
        payload: { event: "piece_rejected" },
        status: "pending",
        updatedAt: Date.now() - 3_600_000,
      });
    });
    await expect(hook.t.mutation(internal.webhooks.sweep, {})).resolves.toBe(1);
    await runScheduled(hook.t);
    const settled = await deliveries(hook.t);
    expect(settled.map((row) => row.status)).toStrictEqual(["delivered"]);
  });

  it("lists deliveries newest first and redelivers a failed one", async () => {
    hook.answer = () => Promise.resolve(new Response("nope", { status: 502 }));
    await decide(hook.t, { action: "edit", id: "p1", note: "again" });
    await runScheduled(hook.t);
    const failed = await hook.t.query(api.webhooks.list, {
      limit: 10,
      secret: SERVER_SECRET,
      status: "failed",
    });
    expect(failed.deliveries.map((row) => row.status)).toStrictEqual(["failed"]);
    const id = failed.deliveries[0]?.id ?? "";
    hook.answer = () => Promise.resolve(new Response("ok", { status: 200 }));
    await expect(
      hook.t.mutation(api.webhooks.redeliver, { id, secret: SERVER_SECRET }),
    ).resolves.toStrictEqual({ ok: true });
    await runScheduled(hook.t);
    const all = await hook.t.query(api.webhooks.list, { limit: 10, secret: SERVER_SECRET });
    expect(all.deliveries[0]).toMatchObject({ attempts: 1, id, status: "delivered" });
    await expect(
      hook.t.mutation(api.webhooks.redeliver, { id: "nope", secret: SERVER_SECRET }),
    ).resolves.toStrictEqual({ error: "unknown delivery", status: 404 });
  });
});

describe("the backoff policy", () => {
  it("waits 10 s, 30 s, 2 min, 10 min, 30 min and 2 h, then gives up after the 7th attempt", async () => {
    const waits = await Effect.runPromise(
      Effect.forEach([1, 2, 3, 4, 5, 6, 7], (attempts) => nextDelay(attempts)),
    );
    expect(waits).toStrictEqual([...BACKOFF_MS.map((wait) => Option.some(wait)), Option.none()]);
  });
});
