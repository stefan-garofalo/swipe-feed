// Work that runs after the response is sent (Background, i.e. next/server after()): publish a "Post now" once its undo
// hold is over, and relay edit/batch requests to the pipeline webhook. The cron is the backstop for both.
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Background } from "../../platform/effect/background";
import { relay } from "../relay/operations";
import type { FollowUp } from "./contract";
import { publishOne } from "./publisher";

/** Longer holds are left to the cron. */
const LONGEST_WAIT_MS = 90_000;
/** A little past the hold, so the request is due when the publisher looks. */
const AFTER_HOLD_MS = 1500;
/** The function's own time budget (Vercel maxDuration is 300 s). */
const BUDGET_MS = 250_000;

/** "Post now": waits out the undo hold inside the same function, then publishes just that request. Never fails. */
export const publishAfterHold = Effect.fn("Publish.afterHold")(function* (
  requestId: string,
  runAt: string | null,
) {
  const start = yield* Clock.currentTimeMillis;
  const due = runAt === null ? start : Date.parse(runAt);
  const wait = Math.max(0, Number.isNaN(due) ? 0 : due - start) + AFTER_HOLD_MS;
  if (wait > LONGEST_WAIT_MS) {
    return;
  }
  yield* Effect.sleep(Duration.millis(wait));
  yield* publishOne(requestId, start + BUDGET_MS).pipe(
    Effect.catchCause((cause) => Effect.logError("publish after hold", cause)),
    Effect.annotateLogs({ requestId }),
  );
});

/** Relays one request after the response; a failure is recorded on the request and retried by the cron. */
const relayAfter = (requestId: string) =>
  relay(requestId).pipe(
    Effect.asVoid,
    Effect.catchCause((cause) => Effect.logError("relay after response", cause)),
    Effect.annotateLogs({ requestId }),
  );

/** Schedules the after-response work for a request: the publish after its hold, the pipeline relay, or both. */
export const followUp = Effect.fn("Publish.followUp")(function* (work: FollowUp) {
  const background = yield* Background;
  if (work.publish === true) {
    yield* background.run(publishAfterHold(work.requestId, work.runAt ?? null));
  }
  if (work.relay === true) {
    yield* background.run(relayAfter(work.requestId));
  }
});

/** The fields of a decide / thread / request / batch mutation result that say what to do next. */
export interface WriteResult {
  readonly duplicate?: boolean;
  readonly relay?: boolean;
  readonly requestId?: string | null;
  readonly runAt?: string | null;
  readonly when?: string | null;
}

/**
 * The follow-up a mutation result asks for: a new "Post now" (not a duplicate) publishes after its hold, and a result
 * with `relay` goes to the pipeline webhook. `publishId` publishes that request right away (a Retry).
 */
export const followUpResult = (result: WriteResult, publishId?: string) => {
  const requestId = result.requestId ?? "";
  const work: FollowUp[] = [];
  if (publishId !== undefined && publishId !== "") {
    work.push({ publish: true, requestId: publishId, runAt: null });
  } else if (requestId !== "" && result.when === "now" && result.duplicate !== true) {
    work.push({ publish: true, requestId, runAt: result.runAt ?? null });
  }
  if (requestId !== "" && result.relay === true) {
    work.push({ relay: true, requestId });
  }
  return Effect.forEach(work, followUp, { discard: true });
};
