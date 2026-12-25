// The phone writes straight to Convex, so the work that used to run after an owner route's response (publish a "Post
// now" once its undo hold is over, publish a scheduled post at runAt, relay an edit or batch request to the pipeline
// webhook) is handed to the Next.js server from here: the same mutation that queues the request schedules
// `handoff.send`, which calls POST <appUrl>/api/follow-up with CONVEX_SERVER_SECRET. It never depends on the phone
// staying awake. The phone's own follow-up call for a "Post now" is only a faster path: publishing claims the
// request, so it goes out once. A Convex cron (`handoff.kickPublish`) also POSTs /api/cron/publish every few minutes
// as a backstop for migrated rows, missed schedules, stale claims and failed relays.
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { internal } from "../_generated/api";
import type { Cfg } from "./config";
import { iso, kvGet, kvSet, now, requestDoc } from "./db";
import { read, write } from "./effect/services";
import type { Reader, Writer } from "./effect/services";
import { stringOrNull } from "./json";

/** The fields of a decide / thread / batch / reschedule result that say what to do next. */
export interface HandoffAsk {
  readonly duplicate?: boolean;
  readonly relay?: boolean;
  readonly requestId?: string | null;
  readonly runAt?: string | null;
  readonly when?: string | null;
}

/** kv key for the public app origin last seen on a phone write (cron fallback when APP_URL is unset). */
export const APP_URL_KEY = "appUrl";

/** A little past the hold, so the request is due when the publisher looks. */
const AFTER_HOLD_MS = 1500;

const PUBLISH_WHEN = new Set(["now", "auto", "at"]);

const stripSlash = (url: string) => url.replace(/\/$/u, "");

const sendAt = (
  at: number,
  args: { appUrl: string; publish?: true; relay?: true; requestId: string },
) => write((ctx) => ctx.scheduler.runAt(at, internal.handoff.send, args));

/** Schedules the publish hand-off of a request in place of the one still pending, so a moved post has one timer. */
const publishRequestAt = Effect.fn("Handoff.publishRequestAt")(function* (
  at: number,
  appUrl: string,
  requestId: string,
) {
  const row = yield* requestDoc(requestId);
  if (row === null) {
    return;
  }
  const { handoffJob } = row;
  if (handoffJob !== null && handoffJob !== undefined) {
    const job = yield* read((ctx) => ctx.db.system.get(handoffJob));
    if (job?.state.kind === "pending") {
      yield* write((ctx) => ctx.scheduler.cancel(handoffJob));
    }
  }
  const next = yield* sendAt(at, { appUrl, publish: true, requestId });
  yield* write((ctx) => ctx.db.patch(row._id, { handoffJob: next }));
});

/** Schedules the publish cron kick (kept here so `handoff.ts` is not circular with `internal.handoff`). */
export const scheduleKickPublish = (appUrl: string): Effect.Effect<void, never, Writer> =>
  Effect.asVoid(
    write((ctx) => ctx.scheduler.runAfter(0, internal.handoff.kickPublish, { appUrl })),
  );

/** Stores the public origin so the publish cron can find the app without a Convex env var. */
export const rememberAppUrl = (appUrl: string): Effect.Effect<void, never, Reader | Writer> => {
  const trimmed = stripSlash(appUrl.trim());
  return trimmed === "" ? Effect.void : kvSet(APP_URL_KEY, trimmed);
};

/** The origin stored by a prior hand-off, or empty. */
export const storedAppUrl = Effect.gen(function* () {
  const row = yield* kvGet(APP_URL_KEY);
  const value = stringOrNull(row?.v);
  return value === null ? "" : stripSlash(value.trim());
});

/**
 * Public app origin for cron kicks: Convex `APP_URL`, else `SWIPE_FEED_URL`, else the origin remembered from a phone
 * write. Empty when none are set (the sweep skips the kick).
 */
export const resolveAppUrl = Effect.gen(function* () {
  const app = yield* Config.String("APP_URL").pipe(Config.withDefault(""), Effect.orDie);
  const swipe = yield* Config.String("SWIPE_FEED_URL").pipe(Config.withDefault(""), Effect.orDie);
  const fromEnv = stripSlash((app.trim() === "" ? swipe : app).trim());
  return fromEnv === "" ? yield* storedAppUrl : fromEnv;
});

/** When a publish hand-off should fire for a queued request. */
export const publishAt = (when: string, runAt: string | null | undefined, current: number) => {
  const due = Date.parse(runAt ?? "");
  const base = Number.isNaN(due) ? current : Math.max(current, due);
  return when === "now" ? base + AFTER_HOLD_MS : base;
};

/** Schedules the server's after-write work for a result and answers the result unchanged. */
export const handOff = <A extends HandoffAsk>(
  result: A,
  cfg: Cfg,
): Effect.Effect<A, never, Reader | Writer> =>
  Effect.gen(function* () {
    yield* rememberAppUrl(cfg.appUrl);
    const requestId = result.requestId ?? "";
    if (cfg.appUrl === "" || requestId === "") {
      return result;
    }
    const current = yield* now;
    const when = result.when ?? "";
    if (PUBLISH_WHEN.has(when) && result.duplicate !== true) {
      yield* publishRequestAt(publishAt(when, result.runAt, current), cfg.appUrl, requestId);
    }
    if (result.relay === true) {
      yield* sendAt(current, { appUrl: cfg.appUrl, relay: true, requestId });
    }
    return result;
  });

/** A Retry from the Activity sheet publishes that request right away. */
export const handOffRetry = (
  requestId: string,
  cfg: Cfg,
): Effect.Effect<void, never, Reader | Writer> =>
  Effect.gen(function* () {
    yield* rememberAppUrl(cfg.appUrl);
    if (cfg.appUrl === "" || requestId === "") {
      return;
    }
    const current = yield* now;
    yield* publishRequestAt(current, cfg.appUrl, requestId);
  });

/**
 * Hands a still-queued post to the server at its current runAt (reschedule, or any path that moved the slot). Cron
 * remains the backstop if this is missed.
 */
export const handOffQueued = (
  requestId: string,
  cfg: Cfg,
): Effect.Effect<void, never, Reader | Writer> =>
  Effect.gen(function* () {
    yield* rememberAppUrl(cfg.appUrl);
    if (cfg.appUrl === "" || requestId === "") {
      return;
    }
    const row = yield* requestDoc(requestId);
    if (row?.status !== "queued") {
      return;
    }
    const current = yield* now;
    const when = row.scheduleMode === "now" ? "now" : "at";
    yield* publishRequestAt(publishAt(when, iso(row.runAt), current), cfg.appUrl, requestId);
  });
