// One standalone post: check it is not up already, upload its media (reusing a saved upload), commit, send, finish.
// Quote posts never reach X on self-serve plans: they hand off to the owner (awaiting_owner) instead.
import { api } from "@convex/_generated/api";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { quoteTweetId } from "../../integrations/x/text";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import { notifyQuoteReady } from "../push/operations";
import type { Outcome } from "./contract";
import type { Run, RunSteps } from "./run";
import { decodePostPayload, EMPTY_POST } from "./schemas";

/** The outcome when this caption must not go out (it is up already, or may be), or None when it may be sent. */
const blocker = (steps: RunSteps, caption: string) =>
  Effect.gen(function* () {
    const done = yield* steps.existing(0);
    if (done?.status === "posted") {
      return Option.some(yield* steps.finish(done.tweetId ?? "", done.url ?? null, "posted"));
    }
    if (done !== null) {
      return Option.some(
        yield* steps.fail(
          "An earlier attempt may have reached X (unknown outcome). Check X before retrying.",
        ),
      );
    }
    const duplicate = yield* steps.sameCaption(caption);
    if (duplicate?.status === "posted") {
      return Option.some(
        yield* steps.finish(
          duplicate.tweetId ?? "",
          duplicate.url ?? null,
          "already posted (same caption), not posted again",
        ),
      );
    }
    if (duplicate !== null) {
      return Option.some(
        yield* steps.fail(
          "The same caption may already be on X (an earlier attempt had an unknown outcome). Not posted again. Check X.",
        ),
      );
    }
    return Option.none<Outcome>();
  });

/** The post's X media ids, or the outcome when X is still processing its video. */
const media = (steps: RunSteps, run: Run, key: string) =>
  Effect.gen(function* () {
    if (key === "") {
      return { mediaIds: [] };
    }
    yield* steps.progress("Uploading media to X");
    const saveIds = (ids: readonly string[]) =>
      steps.backend.mutation(api.publisher.saveMediaIds, { id: run.request.id, ids: [...ids] });
    return yield* steps.mediaIdFor(key, run.request.xMediaIds?.[0] ?? null).pipe(
      Effect.tap((mediaId) => saveIds([mediaId])),
      Effect.map((mediaId) => ({ mediaIds: [mediaId] })),
      Effect.catchTag("XMediaPending", (pending) =>
        Effect.map(steps.waitForMedia(saveIds([pending.mediaId])), (outcome) => ({ outcome })),
      ),
    );
  });

/** Hand the quote post to the owner: park it, push a deep link, never call X. */
const handOffQuote = (steps: RunSteps, run: Run, caption: string) =>
  Effect.gen(function* () {
    const settings = yield* AppConfig;
    const outcome = yield* steps.backend.mutation(api.publisher.handOffQuote, {
      cfg: convexCfg(settings),
      id: run.request.id,
      token: run.token,
    });
    if (outcome === "awaiting_owner") {
      const title = caption.length > 80 ? `${caption.slice(0, 77)}…` : caption;
      yield* notifyQuoteReady(run.request.id, title);
    }
    return outcome;
  });

export const postSingle = (steps: RunSteps, run: Run) =>
  Effect.gen(function* () {
    const payload = Option.getOrElse(decodePostPayload(run.request.payload), () => EMPTY_POST);
    const caption = payload.caption.trim();
    if (caption === "") {
      return yield* steps.fail("caption is empty");
    }
    // Self-serve X plans refuse quote_tweet_id: divert before media upload or ledger commit.
    if (payload.quoteUrl.trim() !== "") {
      return yield* handOffQuote(steps, run, caption);
    }
    const blocked = yield* blocker(steps, caption);
    if (Option.isSome(blocked)) {
      return blocked.value;
    }
    const uploaded = yield* media(steps, run, payload.media);
    if ("outcome" in uploaded) {
      return uploaded.outcome;
    }
    const go = yield* steps.commit({
      index: 0,
      label: "Sending to X",
      num: payload.num,
      text: caption,
    });
    if (go !== "go") {
      return go;
    }
    const posted = yield* steps.send(0, {
      mediaIds: uploaded.mediaIds,
      quoteTweetId: quoteTweetId(payload.quoteUrl),
      text: caption,
    });
    return yield* steps.finish(
      posted.id,
      posted.url,
      steps.dryRun ? `Dry run: nothing sent to X (${posted.id})` : "posted",
    );
  });
