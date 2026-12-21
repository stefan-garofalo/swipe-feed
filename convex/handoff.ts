// Calls the Next.js server's follow-up route for a request the phone just queued (see convex/lib/handoff.ts). A failed
// call is logged and left to the cron backstop, exactly as a lost `after()` task was before.
import { v } from "convex/values";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { internalAction } from "./_generated/server";
import { runAction } from "./lib/effect/run";
import { HandoffFailed } from "./lib/errors";

const TIMEOUT = Duration.seconds(15);

const serverSecret = Config.String("CONVEX_SERVER_SECRET").pipe(
  Config.withDefault(""),
  Effect.orDie,
);

const failureText = (cause: unknown) => (cause instanceof Error ? cause.message : "fetch failed");

export const send = internalAction({
  args: {
    appUrl: v.string(),
    publish: v.optional(v.boolean()),
    relay: v.optional(v.boolean()),
    requestId: v.string(),
  },
  handler: (ctx, { appUrl, publish, relay, requestId }) =>
    runAction(
      ctx,
      Effect.gen(function* () {
        const secret = yield* serverSecret;
        const response = yield* Effect.tryPromise({
          catch: (cause) => new HandoffFailed({ message: failureText(cause) }),
          try: (signal) =>
            fetch(`${appUrl}/api/follow-up`, {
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
