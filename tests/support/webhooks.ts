// A fake agent webhook endpoint for tests of the signed delivery action. Convex reads AGENT_WEBHOOK_URL and
// AGENT_WEBHOOK_SECRET once per process (Effect's environment provider takes one snapshot), so each test file sets
// them before its first test and the files that need a different environment are separate files.
import { afterEach, beforeEach, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import { SERVER_SECRET, testApp } from "./app";
import type { TestConvex } from "./app";
import { cfgOf, rows, seedPieces } from "./convex";

export const HOOK_URL = "https://hooks.example/cmo";
export const HOOK_SECRET = "whsec_test_0123456789";

/** One POST the fake endpoint received. */
export interface Sent {
  readonly body: string;
  readonly headers: Headers;
  readonly url: string;
}

/** The endpoint's state for the running test: what it received and how it answers. */
export interface Hook {
  answer: () => Promise<Response>;
  sent: Sent[];
  t: TestConvex;
}

/**
 * Fresh deployment with p1 and p2 seeded, fetch answered by `hook.answer`, and Date and setTimeout under the test's
 * control (setImmediate stays real, so Effect fibers keep running between steps).
 */
export const fakeHook = () => {
  const hook: Hook = {
    answer: () => Promise.resolve(new Response("ok", { status: 200 })),
    sent: [],
    t: testApp().t,
  };
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-21T09:00:00Z"));
    hook.answer = () => Promise.resolve(new Response("ok", { status: 200 }));
    hook.sent = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const request = new Request(url, init);
      hook.sent.push({ body: await request.text(), headers: request.headers, url });
      return await hook.answer();
    });
    hook.t = testApp().t;
    await seedPieces(hook.t, 2);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  return hook;
};

/** Runs every scheduled delivery (and every retry it schedules) to the end. */
export const runScheduled = async (t: TestConvex) => {
  await t.finishAllScheduledFunctions(() => {
    vi.runAllTimers();
  });
};

export const deliveries = (t: TestConvex) => rows(t, "webhookDeliveries");

export const cfg = cfgOf({ appUrl: "https://feed.example.com" });

/** The owner's swipe through the server twin, with the server's settings. */
export const decide = (t: TestConvex, body: Readonly<Record<string, string>>) =>
  t.mutation(api.feed.decide, { body, cfg, secret: SERVER_SECRET });
