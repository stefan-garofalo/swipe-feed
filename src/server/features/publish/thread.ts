// A thread posts part by part, each a reply to the one before. Progress is saved after every part, so a retry or a
// run that ran out of time resumes at the next part and never reposts what is up.
import { api } from "@convex/_generated/api";
import type { Doc } from "@convex/_generated/dataModel";
import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { ConfigMissing } from "../../platform/http/errors";
import type { Outcome } from "./contract";
import { SAFETY_MS } from "./run";
import type { PostedPart, Run, RunFailure, RunSteps } from "./run";
import { decodeThreadPayload } from "./schemas";
import type { WantPart } from "./schemas";

type ThreadPart = Doc<"threads">["parts"][number];

/** How one part went: the run stopped (`Stop`), or the part is up, sent now (`posted` Some) or before (None). */
type PartStep = Data.TaggedEnum<{
  Stop: { readonly outcome: Outcome };
  Up: { readonly posted: Option.Option<PostedPart> };
}>;
const PartSteps = Data.taggedEnum<PartStep>();

/** One thread being posted: the wanted parts, their saved progress, and how to save it. */
interface ThreadRun {
  readonly progress: ThreadPart[];
  readonly run: Run;
  readonly save: (url?: string | null) => Effect.Effect<void, ConfigMissing>;
  readonly steps: RunSteps;
  readonly want: readonly WantPart[];
}

const present = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

const nowIso = Effect.map(Clock.currentTimeMillis, (now) => new Date(now).toISOString());

/** What stops this part from being sent now (or that it is already up), or None when it may go out. */
const partBlocker = (thread: ThreadRun, index: number, part: WantPart, ofN: string) =>
  Effect.gen(function* () {
    const { progress, run, save, steps } = thread;
    const previous = progress[index - 1];
    if (index > 0 && !present(previous?.tweetId)) {
      return Option.some(
        PartSteps.Stop({
          outcome: yield* steps.fail(
            `Part ${index} has no post id, so part ${index + 1} can't reply to it. Check X. ${ofN}.`,
          ),
        }),
      );
    }
    const now = yield* Clock.currentTimeMillis;
    if (now > run.deadline - SAFETY_MS) {
      return Option.some(
        PartSteps.Stop({ outcome: yield* steps.requeue(now, `${ofN}, continuing`, true) }),
      );
    }
    const done = yield* steps.existing(index);
    if (done?.status === "posted") {
      progress[index] = {
        ...progress[index],
        itemId: part.itemId,
        text: part.text,
        tweetId: done.tweetId ?? null,
        url: done.url ?? null,
      };
      yield* save();
      return Option.some(PartSteps.Up({ posted: Option.none() }));
    }
    if (done !== null) {
      return Option.some(
        PartSteps.Stop({
          outcome: yield* steps.fail(
            `Part ${index + 1} may already be on X (unknown outcome). Check X before retrying. ${ofN}.`,
          ),
        }),
      );
    }
    if (index === 0) {
      const duplicate = yield* steps.sameCaption(part.text);
      if (duplicate !== null) {
        const what =
          duplicate.status === "posted"
            ? `already went out${present(duplicate.url) ? ` as ${duplicate.url ?? ""}` : ""}`
            : "may already be on X (unknown outcome)";
        return Option.some(
          PartSteps.Stop({
            outcome: yield* steps.fail(`The first post's text ${what}. Not posted again.`),
          }),
        );
      }
    }
    return Option.none<PartStep>();
  });

/** The part's X media ids, or the outcome when X is still processing its video. */
const partMedia = (thread: ThreadRun, index: number) =>
  Effect.gen(function* () {
    const { progress, save, steps } = thread;
    const part = progress[index];
    const itemId = part?.itemId ?? null;
    if (part === undefined || itemId === null || itemId === "") {
      return { mediaIds: [] };
    }
    const key = yield* steps.backend.query(api.publisher.itemMedia, { itemId });
    if (key === null || key === "") {
      return { mediaIds: [] };
    }
    yield* steps.progress(`Uploading media for part ${index + 1} of ${thread.want.length}`);
    return yield* steps.mediaIdFor(key, part.media?.id ?? null).pipe(
      Effect.flatMap((mediaId) =>
        Effect.gen(function* () {
          progress[index] = { ...part, media: { at: yield* nowIso, id: mediaId } };
          yield* save();
          return { mediaIds: [mediaId] };
        }),
      ),
      Effect.catchTag("XMediaPending", (pending) =>
        Effect.gen(function* () {
          progress[index] = { ...part, media: { at: yield* nowIso, id: pending.mediaId } };
          return { outcome: yield* steps.waitForMedia(save()) };
        }),
      ),
    );
  });

const stopped = (thread: ThreadRun, failure: RunFailure, index: number, ofN: string) =>
  Effect.map(thread.steps.settle(failure, `Stopped at part ${index + 1}, ${ofN}. `), (outcome) =>
    PartSteps.Stop({ outcome }),
  );

const postPart = (thread: ThreadRun, index: number) =>
  Effect.gen(function* () {
    const { progress, steps, want } = thread;
    const total = want.length;
    const ofN = `${progress.filter((part) => present(part.tweetId)).length} of ${total} posted`;
    const part = want[index];
    const previous = progress[index - 1];
    if (part === undefined) {
      return PartSteps.Up({ posted: Option.none() });
    }
    const blocked = yield* partBlocker(thread, index, part, ofN);
    if (Option.isSome(blocked)) {
      return blocked.value;
    }
    return yield* Effect.gen(function* () {
      const media = yield* partMedia(thread, index);
      if ("outcome" in media) {
        return PartSteps.Stop({ outcome: media.outcome });
      }
      const go = yield* steps.commit({
        index,
        label: `Sending part ${index + 1} of ${total} to X`,
        num: part.num,
        text: part.text,
      });
      if (go !== "go") {
        return PartSteps.Stop({ outcome: go });
      }
      const posted = yield* steps.send(index, {
        inReplyTo: index > 0 ? (previous?.tweetId ?? null) : null,
        mediaIds: media.mediaIds,
        text: part.text,
      });
      return PartSteps.Up({ posted: Option.some(posted) });
    }).pipe(
      Effect.matchEffect({
        onFailure: (failure) => stopped(thread, failure, index, ofN),
        onSuccess: Effect.succeed,
      }),
    );
  });

/**
 * Posts the parts strictly one after another: each part goes out only after the one before it is up (it replies to
 * it). The outcome when the run stops early, or None once every part is up.
 */
const postParts = (thread: ThreadRun) =>
  Effect.gen(function* () {
    const { progress, run, save, steps, want } = thread;
    for (const [index, wanted] of want.entries()) {
      if (present(progress[index]?.tweetId)) {
        continue;
      }
      const step = yield* postPart(thread, index);
      if (PartSteps.$is("Stop")(step)) {
        return Option.some(step.outcome);
      }
      if (Option.isSome(step.posted)) {
        progress[index] = {
          ...progress[index],
          itemId: wanted.itemId,
          text: wanted.text,
          tweetId: step.posted.value.id,
          url: step.posted.value.url,
        };
        yield* save(progress[0]?.url ?? null);
        yield* steps.backend.mutation(api.publisher.partPosted, {
          id: run.request.id,
          result: `Posted ${index + 1} of ${want.length}`,
          xTweetId: progress[0]?.tweetId ?? null,
        });
      }
    }
    return Option.none<Outcome>();
  });

export const postThread = (steps: RunSteps, run: Run) =>
  Effect.gen(function* () {
    const want = Option.match(decodeThreadPayload(run.request.payload), {
      onNone: (): readonly WantPart[] => [],
      onSome: (payload) => payload.parts,
    });
    const thread = yield* steps.backend.mutation(api.publisher.threadStart, {
      requestId: run.request.id,
    });
    if (thread === null) {
      return yield* steps.fail("the thread is gone");
    }
    const total = want.length;
    if (total === 0) {
      return yield* steps.fail("the thread has no posts");
    }
    const progress: ThreadPart[] = want.map((part, index) => ({
      ...thread.parts[index],
      itemId: part.itemId,
      text: part.text,
    }));
    const save = (url?: string | null) =>
      steps.backend.mutation(
        api.publisher.threadSave,
        url === undefined
          ? { parts: progress, threadId: thread.id }
          : { parts: progress, threadId: thread.id, url },
      );
    const stop = yield* postParts({ progress, run, save, steps, want });
    if (Option.isSome(stop)) {
      return stop.value;
    }
    return yield* steps.finish(
      progress[0]?.tweetId ?? "",
      progress[0]?.url ?? null,
      steps.dryRun ? `Dry run: ${total} posts, nothing sent to X` : `${total} posts in the thread`,
    );
  });
