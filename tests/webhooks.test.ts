import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "../convex/_generated/api";
import { DEFAULT_AGENT_WEBHOOK_URL } from "../convex/webhooks";
import type { Backend } from "@/lib/backend";
import { decide, upsertItems } from "@/lib/feed/items";
import { saveRejection } from "@/lib/feed/rejections";
import { parseJson, record } from "@/lib/json";
import { publishDue } from "@/lib/publish/publisher";
import { createDryRunClient } from "@/lib/x/client";
import { addMedia, body, rows, testBackend } from "./helpers";
import type { TestConvex } from "./helpers";

const HOOK_URL = "https://hooks.example/cmo";
const HOOK_SECRET = "whsec_test_0123456789";

interface Sent {
  body: string;
  headers: Record<string, string>;
  url: string;
}

let backend: Backend;
let t: TestConvex;
let sent: Sent[];
let answer: () => Response;

const saved = { secret: process.env.AGENT_WEBHOOK_SECRET, url: process.env.AGENT_WEBHOOK_URL };

/** Put an env var back the way it was: unset stays unset (assigning undefined would store "undefined"). */
const restoreEnv = (name: string, value: string | undefined) => {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, name);
  } else {
    process.env[name] = value;
  }
};

const runScheduled = async () => {
  await t.finishAllScheduledFunctions(() => {
    vi.runAllTimers();
  });
};

const deliveries = () => rows(t, "webhookDeliveries");

describe("signed agent webhooks", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T09:00:00Z"));
    process.env.AGENT_WEBHOOK_URL = HOOK_URL;
    process.env.AGENT_WEBHOOK_SECRET = HOOK_SECRET;
    process.env.APP_URL = "https://feed.example.com";
    sent = [];
    answer = () => new Response("ok", { status: 200 });
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      sent.push({
        body: String(init.body),
        headers: Object.fromEntries(new Headers(init.headers)),
        url,
      });
      return Promise.resolve(answer());
    });
    ({ backend, t } = testBackend());
    await addMedia(t, "m/p1.png", "m/p2.png");
    await upsertItems(backend, [
      {
        caption: "Caption 1",
        id: "001-effect",
        kind: "still",
        media: "m/p1.png",
        num: 1,
        title: "Effect",
        version: 1,
      },
      {
        caption: "Caption 2",
        id: "002-zod",
        kind: "still",
        media: "m/p2.png",
        num: 2,
        title: "Zod",
        version: 1,
      },
    ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    restoreEnv("AGENT_WEBHOOK_URL", saved.url);
    restoreEnv("AGENT_WEBHOOK_SECRET", saved.secret);
  });

  it("regeneration_requested goes out right away, Stripe-style signed", async () => {
    const edit = await body(
      await decide(backend, { action: "edit", id: "001-effect", note: "make it a diagram" }),
    );
    await runScheduled();
    expect(sent).toHaveLength(1);
    const [hook] = sent;
    const payload = JSON.parse(hook?.body ?? "{}");
    expect(payload).toMatchObject({
      appUrl: "https://feed.example.com",
      event: "regeneration_requested",
      note: "make it a diagram",
      pieceId: "001-effect",
      requestId: edit.requestId,
      slug: "001-effect",
      status: "queued",
      title: "Effect",
    });
    const [stamp, v1] = String(hook?.headers["x-swipe-feed-signature"]).split(",");
    const timestamp = stamp?.replace("t=", "");
    const expected = createHmac("sha256", HOOK_SECRET)
      .update(`${timestamp}.${hook?.body}`)
      .digest("hex");
    expect(v1).toBe(`v1=${expected}`);
    expect(hook?.headers).toMatchObject({
      "content-type": "application/json",
      "x-swipe-feed-event": "regeneration_requested",
    });
  });

  it("piece_rejected carries the optional reason, piece_approved and piece_posted follow the post", async () => {
    await decide(backend, { action: "pass", id: "002-zod" });
    await saveRejection(backend, { itemId: "002-zod", reason: "too salesy" });
    const post = await body(
      await decide(backend, {
        action: "post",
        caption: "Going out",
        id: "001-effect",
        when: "now",
      }),
    );
    vi.setSystemTime(Date.now() + 31_000);
    await publishDue({
      backend,
      handle: "stefangarofalo",
      readMedia: () => Promise.resolve({ contentType: "image/png", data: new Uint8Array([1]) }),
      x: createDryRunClient(),
    });
    await runScheduled();
    const events = sent.map((hook) => record(parseJson(hook.body)));
    expect(events.map((event) => [event.event, event.reason ?? event.status])).toStrictEqual([
      ["piece_rejected", "open"],
      ["piece_rejected", "too salesy"],
      ["piece_approved", "queued"],
      ["piece_posted", "posted"],
    ]);
    expect(events[2]?.requestId).toBe(post.requestId);
  });

  it("retries a non-2xx answer with backoff and records the error, then gives up", async () => {
    answer = () => new Response("nope", { status: 502 });
    await decide(backend, { action: "edit", id: "001-effect", note: "again" });
    await runScheduled();
    const [row] = await deliveries();
    expect(sent).toHaveLength(7);
    expect(row).toMatchObject({
      attempts: 7,
      lastError: "HTTP 502: nope",
      responseStatus: 502,
      status: "failed",
    });
  });

  it("recovers on a later attempt", async () => {
    let calls = 0;
    answer = () => {
      calls += 1;
      return calls < 3
        ? new Response("down", { status: 500 })
        : new Response(null, { status: 204 });
    };
    await decide(backend, { action: "edit", id: "001-effect", note: "again" });
    await runScheduled();
    const [row] = await deliveries();
    expect(row).toMatchObject({
      attempts: 3,
      lastError: null,
      responseStatus: 204,
      status: "delivered",
    });
  });

  it("goes to the default CMO automation URL when AGENT_WEBHOOK_URL is unset", async () => {
    Reflect.deleteProperty(process.env, "AGENT_WEBHOOK_URL");
    await decide(backend, { action: "pass", id: "002-zod" });
    await runScheduled();
    const [row] = await deliveries();
    expect(sent.map((hook) => hook.url)).toStrictEqual([DEFAULT_AGENT_WEBHOOK_URL]);
    expect(row).toMatchObject({ status: "delivered" });
  });

  it("is skipped with a reason when AGENT_WEBHOOK_SECRET is missing, and sends nothing unsigned", async () => {
    delete process.env.AGENT_WEBHOOK_SECRET;
    await decide(backend, { action: "pass", id: "002-zod" });
    await runScheduled();
    const [row] = await deliveries();
    expect(sent).toHaveLength(0);
    expect(row).toMatchObject({ lastError: "AGENT_WEBHOOK_SECRET is not set", status: "skipped" });
  });

  it("the sweep reschedules a delivery whose action never ran", async () => {
    await t.run(async (ctx) => {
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
    await expect(t.mutation(internal.webhooks.sweep, {})).resolves.toBe(1);
    await runScheduled();
    const settled = await deliveries();
    expect(settled.map((row) => row.status)).toStrictEqual(["delivered"]);
  });
});
