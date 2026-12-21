// The phone writes straight to Convex, so the work that used to run after an owner route's response (publish a "Post
// now" once its undo hold is over, relay an edit or batch request to the pipeline webhook) is handed to the Next.js
// server from here: the same mutation that queues the request schedules `handoff.send`, which calls
// POST <appUrl>/api/follow-up with CONVEX_SERVER_SECRET. It never depends on the phone staying awake. The phone's own
// follow-up call for a "Post now" is only a faster path: publishing claims the request, so it goes out once.
import * as Effect from "effect/Effect";
import { internal } from "../_generated/api";
import type { Cfg } from "./config";
import { now } from "./db";
import { write } from "./effect/services";
import type { Reader, Writer } from "./effect/services";

/** The fields of a decide / thread / batch result that say what to do next. */
export interface HandoffAsk {
  readonly duplicate?: boolean;
  readonly relay?: boolean;
  readonly requestId?: string | null;
  readonly runAt?: string | null;
  readonly when?: string | null;
}

/** A little past the hold, so the request is due when the publisher looks. */
const AFTER_HOLD_MS = 1500;

const sendAt = (
  at: number,
  args: { appUrl: string; publish?: true; relay?: true; requestId: string },
) => write((ctx) => ctx.scheduler.runAt(at, internal.handoff.send, args));

/** Schedules the server's after-write work for a result and answers the result unchanged. */
export const handOff = <A extends HandoffAsk>(
  result: A,
  cfg: Cfg,
): Effect.Effect<A, never, Reader | Writer> =>
  Effect.gen(function* () {
    const requestId = result.requestId ?? "";
    if (cfg.appUrl === "" || requestId === "") {
      return result;
    }
    const current = yield* now;
    if (result.when === "now" && result.duplicate !== true) {
      const due = Date.parse(result.runAt ?? "");
      const at = (Number.isNaN(due) ? current : Math.max(current, due)) + AFTER_HOLD_MS;
      yield* sendAt(at, { appUrl: cfg.appUrl, publish: true, requestId });
    }
    if (result.relay === true) {
      yield* sendAt(current, { appUrl: cfg.appUrl, relay: true, requestId });
    }
    return result;
  });

/** A Retry from the Activity sheet publishes that request right away. */
export const handOffRetry = (requestId: string, cfg: Cfg): Effect.Effect<void, never, Writer> =>
  cfg.appUrl === ""
    ? Effect.void
    : Effect.flatMap(now, (current) =>
        sendAt(current, { appUrl: cfg.appUrl, publish: true, requestId }),
      );
