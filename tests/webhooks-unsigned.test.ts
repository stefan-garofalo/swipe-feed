import { describe, expect, it } from "vitest";
import { decide, deliveries, fakeHook, HOOK_URL, runScheduled } from "./support/webhooks";

// Convex reads its environment once per process, so this file runs without AGENT_WEBHOOK_SECRET from the start.
process.env.AGENT_WEBHOOK_URL = HOOK_URL;
Reflect.deleteProperty(process.env, "AGENT_WEBHOOK_SECRET");

const hook = fakeHook();

describe("signed agent webhooks without AGENT_WEBHOOK_SECRET", () => {
  it("is skipped with a reason and sends nothing unsigned", async () => {
    await decide(hook.t, { action: "pass", id: "p2" });
    await runScheduled(hook.t);
    const [row] = await deliveries(hook.t);
    expect(hook.sent).toHaveLength(0);
    expect(row).toMatchObject({
      attempts: 0,
      lastError: "AGENT_WEBHOOK_SECRET is not set",
      nextAttemptAt: null,
      status: "skipped",
    });
  });
});
