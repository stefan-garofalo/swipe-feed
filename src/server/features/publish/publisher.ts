// The publisher: takes due post and thread requests and sends them to X. Run by /api/cron/publish and, for "Post now",
// right after the undo hold (follow-up.ts). Several runs may overlap; the rules below and in run.ts make that safe.
//
// Never twice (backend.publish-never-twice):
//  1. claim   a request moves queued -> claimed with a fresh lock token in one mutation; only one run wins.
//  2. ledger  every X call is preceded by api.publisher.commit (run.ts), which re-checks the lock and inserts the
//             unique xPosts(requestId, partIndex) row.
//  3. unknown an outcome that may have reached X is recorded as 'unknown' and never retried automatically.
//  4. order   thread parts post strictly one after another (thread.ts).
import { randomUUID } from "node:crypto";
import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { inWindow, nextSlot } from "@convex/lib/schedule/slots";
import type { HotHours } from "@convex/lib/schedule/slots";
import { ConvexBackend } from "../../integrations/convex/backend";
import { XApi } from "../../integrations/x/client";
import { AppConfig } from "../../platform/config/app-config";
import type { Outcome, Ran } from "./contract";
import { StepFailed } from "./errors";
import { runSteps, SAFETY_MS } from "./run";
import type { Run, RunSteps } from "./run";
import { postSingle } from "./single";
import { postThread } from "./thread";

const RUN_MS = 240_000;
const LATE_MS = 60 * 60_000;
/**
 * A post goes up a moment after its slot (or minutes, when the cron picks it up), so the next slot is a little less
 * than the gap away from it. Up to this much less still counts as spaced; without it every on-time post would move.
 */
const SLOT_DRIFT_MS = 5 * 60_000;
const SPACING_RANGE = { max: 360, min: 30 };

type QueuedRequest = NonNullable<FunctionReturnType<typeof api.publisher.request>>;

const validSpacing = (value: number | null): value is number =>
  value !== null &&
  Number.isInteger(value) &&
  value >= SPACING_RANGE.min &&
  value <= SPACING_RANGE.max;

/**
 * Auto-scheduled posts keep their spacing even if something went out after they were scheduled ("Post now", a
 * manual time), and a post the cron reaches long after its slot, outside the window, waits for the next slot instead
 * of going out at night. True when the request was moved.
 */
const respace = Effect.fnUntraced(function* (request: QueuedRequest) {
  // Finishing a started thread never waits.
  if (request.scheduleMode !== "auto" || request.threadStarted) {
    return false;
  }
  const settings = yield* AppConfig;
  const backend = yield* ConvexBackend;
  const state = yield* backend.query(api.schedule.state, { excludeId: request.id });
  const spacing = validSpacing(state.spacingMin) ? state.spacingMin : settings.spacingMin;
  const window: HotHours = {
    end: settings.window.end,
    spacingMs: spacing * 60_000,
    start: settings.window.start,
    timeZone: settings.window.timeZone,
  };
  const at = yield* Clock.currentTimeMillis;
  const tooClose = state.lastPosted > 0 && at - state.lastPosted < window.spacingMs - SLOT_DRIFT_MS;
  const lateAtNight = !inWindow(at, window) && at - (request.runAt ?? at) > LATE_MS;
  if (!(tooClose || lateAtNight)) {
    return false;
  }
  const runAt = nextSlot({ after: at, occupied: state.occupied, window });
  const why = tooClose
    ? `another post went out ${Math.round((at - state.lastPosted) / 60_000)} min ago`
    : "its slot passed outside hot hours";
  return yield* backend.mutation(api.publisher.respace, { id: request.id, runAt, why });
});

const causeMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};

/** Posts a claimed request; any failure is settled on the request (requeued or failed), never left claimed. */
const post = (steps: RunSteps, run: Run) =>
  (run.request.kind === "thread" ? postThread(steps, run) : postSingle(steps, run)).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning("publish error", cause).pipe(Effect.annotateLogs({ id: run.request.id })),
    ),
    Effect.catchCause((cause) => {
      // An interrupted run (the function is shutting down) stays claimed; the stale sweep settles it.
      if (Cause.hasInterrupts(cause)) {
        return Effect.interrupt;
      }
      const typed = Cause.findErrorOption(cause);
      // A defect (a Convex call that failed, a bug) is settled like a transient error, so it is retried.
      return steps.settle(
        Option.isSome(typed) ? typed.value : new StepFailed({ message: causeMessage(cause) }),
        "",
      );
    }),
  );

/** Publishes one due request: "busy" when it is not queued (or another run claimed it first). */
export const publishOne = Effect.fn("Publisher.publishOne")(function* (
  id: string,
  deadline?: number,
) {
  const backend = yield* ConvexBackend;
  const end = deadline ?? (yield* Clock.currentTimeMillis) + RUN_MS;
  const queued = yield* backend.query(api.publisher.request, { id });
  if (queued?.status !== "queued") {
    return "busy" satisfies Outcome;
  }
  if (yield* respace(queued)) {
    return "rescheduled" satisfies Outcome;
  }
  const token = randomUUID();
  const request = yield* backend.mutation(api.publisher.claim, { id, token });
  if (request === null) {
    return "busy" satisfies Outcome;
  }
  const run: Run = { deadline: end, request, token };
  const steps = yield* runSteps(run);
  const outcome: Outcome = yield* post(steps, run);
  return outcome;
});

/** Runs that died mid-flight (timeout, crash): with a part in 'pending' the outcome is unknown, otherwise retry. */
export const sweepStale = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  return yield* backend.mutation(api.publisher.sweepStale, {});
});

export interface PublishDue {
  readonly deadline?: number;
  readonly limit?: number;
  readonly onlyId?: string;
}

/** Publishes the due requests one at a time, in order, until the time budget runs low. */
export const publishDue = Effect.fn("Publisher.publishDue")(function* (options: PublishDue = {}) {
  const backend = yield* ConvexBackend;
  const x = yield* XApi;
  const deadline = options.deadline ?? (yield* Clock.currentTimeMillis) + RUN_MS;
  yield* sweepStale;
  const limit = options.limit ?? 10;
  const due = yield* backend.query(
    api.publisher.dueIds,
    options.onlyId === undefined ? { limit } : { limit, onlyId: options.onlyId },
  );
  const ran: Ran[] = [];
  for (const id of due) {
    if ((yield* Clock.currentTimeMillis) > deadline - SAFETY_MS) {
      break;
    }
    ran.push({ id, outcome: yield* publishOne(id, deadline) });
  }
  yield* backend.mutation(api.publisher.recordRun, {
    info: { dryRun: x.dryRun, last: ran.slice(0, 5), ran: ran.length },
  });
  return ran;
});
