// Calls the Next.js server's follow-up route for a request the phone just queued (see convex/lib/handoff.ts), and the
// publish cron for due posts. A failed call is logged and left to the next cron tick, exactly as a lost `after()` task
// was before.
import { v } from "convex/values";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { runAction, runMutation, runQuery } from "./lib/effect/run";
import { HandoffFailed } from "./lib/errors";
import { resolveAppUrl, scheduleKickPublish, storedAppUrl } from "./lib/handoff";

const TIMEOUT = Duration.seconds(15);

const serverSecret = Config.String("CONVEX_SERVER_SECRET").pipe(
  Config.withDefault(""),
  Effect.orDie,
);

const failureText = (cause: unknown) => (cause instanceof Error ? cause.message : "fetch failed");

/** The origin remembered from a phone write (cron fallback when APP_URL / SWIPE_FEED_URL are unset). */
export const rememberedUrl = internalQuery({
  args: {},
  handler: (ctx) => runQuery(ctx, storedAppUrl),
});

export const send = internalAction({
  args: {
    appUrl: v.string(),
    publish: v.optional(v.boolean()),
    relay: v.optional(v.boolean()),
    requestId: v.string(),
  },
  handler: (ctx, { appUrl: origin, publish, relay, requestId }) =>
    runAction(
      ctx,
      Effect.gen(function* () {
        const secret = yield* serverSecret;
        const response = yield* Effect.tryPromise({
          catch: (cause) => new HandoffFailed({ message: failureText(cause) }),
          try: (signal) =>
            fetch(`${origin}/api/follow-up`, {
              body: JSON.stringify({ publish, relay, requestId, runAt: null }),
              headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
              method: "POST",
              signal,
            }),
        }).pipe(
          Effect.timeoutOrElse({
            duration: TIMEOUT,
            orElse: () => Effect.fail(new HandoffFailed({ message: "timed out" })),
          }),
        );
        if (!response.ok) {
          return yield* new HandoffFailed({ message: `HTTP ${response.status}` });
        }
        return yield* Effect.logInfo("follow-up handed to the server");
      }).pipe(
        Effect.catchTag("HandoffFailed", (failed) =>
          Effect.logWarning("follow-up hand-off failed; the cron will pick it up", failed.message),
        ),
        Effect.annotateLogs({ publish: publish === true, relay: relay === true, requestId }),
      ),
    ),
});

/**
 * POSTs /api/cron/publish with CONVEX_SERVER_SECRET. Scheduled by `sweep` once the app origin is resolved.
 */
export const kickPublish = internalAction({
  args: { appUrl: v.string() },
  handler: (ctx, { appUrl: origin }) =>
    runAction(
      ctx,
      Effect.gen(function* () {
        const secret = yield* serverSecret;
        const response = yield* Effect.tryPromise({
          catch: (cause) => new HandoffFailed({ message: failureText(cause) }),
          try: (signal) =>
            fetch(`${origin}/api/cron/publish`, {
              headers: { authorization: `Bearer ${secret}` },
              method: "POST",
              signal,
            }),
        }).pipe(
          Effect.timeoutOrElse({
            duration: TIMEOUT,
            orElse: () => Effect.fail(new HandoffFailed({ message: "timed out" })),
          }),
        );
        if (!response.ok) {
          return yield* new HandoffFailed({ message: `HTTP ${response.status}` });
        }
        return yield* Effect.logInfo("publish cron handed to the server");
      }).pipe(
        Effect.catchTag("HandoffFailed", (failed) =>
          Effect.logWarning(
            "publish cron hand-off failed; the next tick will retry",
            failed.message,
          ),
        ),
        Effect.annotateLogs({ route: "/api/cron/publish" }),
      ),
    ),
});

/**
 * Convex cron entry: resolve the public origin and schedule `kickPublish`. Returns 1 when kicked, 0 when no origin
 * is known (set APP_URL on Convex, or approve a post from the phone once).
 */
export const sweep = internalMutation({
  args: {},
  handler: (ctx) =>
    runMutation(
      ctx,
      Effect.gen(function* () {
        const origin = yield* resolveAppUrl;
        if (origin === "") {
          return 0;
        }
        yield* scheduleKickPublish(origin);
        return 1;
      }),
    ),
});
