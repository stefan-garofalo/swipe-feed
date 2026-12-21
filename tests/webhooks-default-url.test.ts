import { describe, expect, it } from "vitest";
import { DEFAULT_AGENT_WEBHOOK_URL } from "../convex/webhooks";
import { decide, deliveries, fakeHook, HOOK_SECRET, runScheduled } from "./support/webhooks";

// Convex reads its environment once per process, so this file runs without AGENT_WEBHOOK_URL from the start.
Reflect.deleteProperty(process.env, "AGENT_WEBHOOK_URL");
process.env.AGENT_WEBHOOK_SECRET = HOOK_SECRET;

const hook = fakeHook();

describe("signed agent webhooks without AGENT_WEBHOOK_URL", () => {
  it("goes to the default CMO automation URL", async () => {
    await decide(hook.t, { action: "pass", id: "p2" });
    await runScheduled(hook.t);
    const [row] = await deliveries(hook.t);
    expect(hook.sent.map((sent) => sent.url)).toStrictEqual([DEFAULT_AGENT_WEBHOOK_URL]);
    expect(row).toMatchObject({ status: "delivered" });
  });
});
