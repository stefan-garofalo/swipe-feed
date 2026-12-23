// What the headless walk-throughs share: where the app runs, the pass/fail report, the agent's side over its HTTP API,
// and the iOS keyboard as a page sees it.
import * as Schema from "effect/Schema";
import type { Locator, Page } from "playwright-core";

export const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/u, "");
export const PASSCODE = process.env.OWNER_PASSCODE ?? "";
const AGENT_TOKEN = process.env.AGENT_TOKEN ?? "";
const SHOTS = process.env.SHOTS ?? "";

let failed = 0;
export const report = (passed: boolean, message: string) => {
  process.stdout.write(`${passed ? "  ok   " : "  FAIL "}${message}\n`);
  if (!passed) {
    failed += 1;
  }
};

/** Print the verdict and set the exit code. */
export const finish = () => {
  process.stdout.write(failed > 0 ? `${failed} failed\n` : "all passed\n");
  process.exitCode = failed > 0 ? 1 : 0;
};

const AgentReplySchema = Schema.Struct({
  added: Schema.optional(Schema.Finite),
  rejections: Schema.optional(
    Schema.Array(Schema.Struct({ id: Schema.String, reason: Schema.String })),
  ),
  requests: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        kind: Schema.String,
        payload: Schema.Struct({ text: Schema.optional(Schema.String) }),
      }),
    ),
  ),
});
const decodeReply = Schema.decodeUnknownSync(AgentReplySchema);

export const agent = async (path: string, body?: Schema.JsonObject) => {
  const response = await fetch(`${BASE}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${AGENT_TOKEN}`, "content-type": "application/json" },
    method: body === undefined ? "GET" : "POST",
  });
  return decodeReply(await response.json());
};

export const shot = async (page: Page, name: string) => {
  if (SHOTS !== "") {
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  }
};

/** Whether a wait ended well (a timeout reads as false; the next report says what was missing). */
export const succeeds = async (task: Promise<unknown>) => {
  try {
    await task;
    return true;
  } catch {
    return false;
  }
};

/** Whether the locator shows up within the timeout. */
export const appears = async (locator: Locator, timeout = 8000) =>
  await succeeds(locator.first().waitFor({ timeout }));

/**
 * iOS keeps the layout viewport tall and shrinks only visualViewport. Real phones also shift
 * `offsetTop` when focusing a field — pass both so the sheet pins with top+height (not bottom+inset).
 */
export const simulateKeyboard = async (page: Page, inset: number, offsetTop = 0) => {
  await page.evaluate(
    ({ keyboard, offset }) => {
      const visual = window.visualViewport;
      if (visual === null) {
        return;
      }
      const height = Math.max(0, window.innerHeight - keyboard - offset);
      Object.defineProperty(visual, "height", { configurable: true, get: () => height });
      Object.defineProperty(visual, "offsetTop", { configurable: true, get: () => offset });
      visual.dispatchEvent(new Event("resize"));
      visual.dispatchEvent(new Event("scroll"));
    },
    { keyboard: inset, offset: offsetTop },
  );
};
