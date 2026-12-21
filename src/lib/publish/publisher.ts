// The publisher: takes due post and thread requests and sends them to X. Run by /api/cron/publish and, for "Post now",
// right after the undo hold. Several runs may overlap; the rules below make that safe.
//
// Never twice:
//  1. claim   a request moves queued -> claimed with a fresh lock token in one mutation; only one run wins.
//  2. ledger  right before each API call, one mutation checks the request is still ours and live (Undo is a mutation
//             too) and inserts xPosts(requestId, partIndex) as 'pending'. That pair is unique, so no run can send the
//             same part again. Outcomes: 'posted' (with the id) or 'unknown'.
//  3. unknown an API call that may have reached X (timeout, network error, 5xx) is never retried automatically:
//             the request fails with "Check X before retrying". Your Retry is the only way to send it again.
//  4. caption the same caption from another request in the last 14 days is not posted again (the Oct 30 lesson).
// Threads post part by part, each a reply to the one before; progress is saved after every part, so a retry or
// a run that ran out of time resumes at the next part and never reposts what is up.
import { createHash, randomUUID } from "node:crypto";
import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { cfg } from "../backend";
import type { Backend } from "../backend";
import { nowMs } from "../clock";
import { isList, isNumber, isText, record } from "../json";
import type { Json, JsonRecord } from "../json";
import type { MediaReader } from "../media";
import { inWindow, nextSlot } from "../schedule/hot-hours";
import { scheduleState } from "../schedule/service";
import { XApiError, XMediaPending } from "../x/client";
import type { XApi } from "../x/client";
import { quoteTweetId, tweetUrl } from "../x/text";
import { XNotConnected } from "../x/token-store";

export interface PublishDeps {
  backend: Backend;
  handle?: string;
  log?: (message: string, data?: JsonRecord) => void;
  readMedia: MediaReader;
  x: XApi;
}
export type Outcome =
  | "busy"
  | "canceled"
  | "failed"
  | "partial"
  | "posted"
  | "rescheduled"
  | "retry";

type Request = Doc<"requests">;
type ThreadPart = Doc<"threads">["parts"][number];

/** Same key the old agent ledger and analytics/lib/from_feed.py use. */
export const captionHash = (caption: string) =>
  createHash("sha256")
    .update(
      String(caption || "")
        .replaceAll(/\s+/gu, " ")
        .trim()
        .slice(0, 200)
        .toLowerCase(),
    )
    .digest("hex")
    .slice(0, 24);

const BACKOFF_MIN = [2, 5, 15, 30, 60, 120];
const MAX_ATTEMPTS = BACKOFF_MIN.length + 1;
const DEDUPE_MS = 14 * 86_400_000;
const SAFETY_MS = 20_000;

interface Run {
  deadline: number;
  deps: PublishDeps;
  request: Request;
  token: string;
}

const fail = ({ deps, request, token }: Run, message: string): Promise<Outcome> =>
  deps.backend.mutation(api.publisher.fail, { id: request.id, message, token });

const requeue = (
  { deps, request, token }: Run,
  at: number,
  message: string,
  refund = false,
): Promise<Outcome> =>
  deps.backend.mutation(api.publisher.requeue, { at, id: request.id, message, refund, token });

const finish = (
  { deps, request }: Run,
  tweetId: string,
  url: string | null,
  result: string,
): Promise<Outcome> =>
  deps.backend.mutation(api.publisher.finish, { cfg: cfg(), id: request.id, result, tweetId, url });

const progress = async ({ deps, request, token }: Run, result: string) => {
  await deps.backend.mutation(api.publisher.progress, { id: request.id, result, token });
};

const existing = ({ deps, request }: Run, partIndex: number) =>
  deps.backend.query(api.publisher.existing, { partIndex, requestId: request.id });

const sameCaption = ({ deps, request }: Run, text: string) =>
  deps.backend.query(api.publisher.sameCaption, {
    dry: deps.x.dryRun,
    hash: captionHash(text),
    requestId: request.id,
    since: nowMs() - DEDUPE_MS,
  });

const mediaIdFor = async ({ deadline, deps }: Run, key: string, saved: string | null) => {
  if (saved) {
    try {
      if (await deps.x.waitMedia(saved, { deadline })) {
        return saved;
      }
    } catch (error) {
      if (error instanceof XMediaPending) {
        throw error;
      }
    }
  }
  const stored = await deps.backend.query(api.publisher.mediaType, { key });
  const { contentType, data } = await deps.readMedia(key);
  return deps.x.uploadMedia(data, stored ?? contentType, { deadline });
};

/** The commit point. After this returns 'go', Undo is refused and this part is never sent again by any run. */
const commit = (
  { deps, request, token }: Run,
  partIndex: number,
  text: string,
  num: number | null,
  label: string,
) =>
  deps.backend.mutation(api.publisher.commit, {
    dry: deps.x.dryRun,
    hash: captionHash(text),
    label,
    num,
    partIndex,
    requestId: request.id,
    token,
  });

/** The text of anything thrown: its `message` when it has one, else the value itself. */
const errorText = (cause: unknown) => {
  // new Object() boxes primitives and turns null into an empty object, so only real objects can carry a message.
  const box = new Object(cause);
  return String("message" in box ? (box.message ?? cause) : cause);
};

const send = async (
  { deps, request }: Run,
  partIndex: number,
  tweet: Parameters<XApi["createTweet"]>[0],
) => {
  try {
    const response = await deps.x.createTweet(tweet);
    const url = deps.x.dryRun ? null : tweetUrl(response.id, deps.handle);
    await deps.backend.mutation(api.publisher.sent, {
      partIndex,
      requestId: request.id,
      tweetId: response.id,
      url,
    });
    return { id: response.id, url };
  } catch (error) {
    // Only the client can tell that a call may have reached X, and it says so with kind 'unknown'. Anything else (X refused it,
    // no token, a failure before the request left) means nothing went out, so the ledger row goes and a retry is allowed.
    await deps.backend.mutation(api.publisher.sendFailed, {
      error: errorText(error),
      partIndex,
      requestId: request.id,
      unknown: error instanceof XApiError && error.kind === "unknown",
    });
    throw error;
  }
};

const waitForMedia = async <T>(run: Run, save: () => Promise<T>) => {
  await save();
  return requeue(
    run,
    nowMs() + 30_000,
    "X is still processing the video, checking again shortly",
    true,
  );
};

const hhmm = (at: number) => `${new Date(at).toISOString().slice(11, 16)} UTC`;

const handleError = (run: Run, cause: unknown, prefix: string): Promise<Outcome> => {
  const message = errorText(cause).slice(0, 400);
  // No usable X connection: nothing was sent. Wait for Connect X without using up attempts.
  if (cause instanceof XNotConnected) {
    return requeue(run, nowMs() + 5 * 60_000, `${prefix}${message}`, true);
  }
  if (cause instanceof XApiError && cause.kind === "unknown") {
    return fail(run, `${prefix}Check X before retrying: ${message}`);
  }
  // Transient: network trouble before anything was sent, X 5xx on upload, rate limits, Blob hiccups. Permanent: X said no (4xx).
  const transient =
    !(cause instanceof XApiError) ||
    cause.kind === "rate_limited" ||
    cause.status === null ||
    cause.status === undefined ||
    cause.status >= 500;
  const { attempts } = run.request;
  if (transient && attempts < MAX_ATTEMPTS) {
    const retryAt = cause instanceof XApiError && cause.retryAt ? cause.retryAt : 0;
    const at = retryAt || nowMs() + (BACKOFF_MIN[Math.max(0, attempts - 1)] ?? 120) * 60_000;
    return requeue(
      run,
      at,
      `${prefix}Not posted yet, retrying at ${hhmm(at)} (attempt ${attempts + 1}): ${message}`,
    );
  }
  return fail(run, `${prefix}${message}`);
};

// ---- one standalone post ----
/** The outcome when this caption must not go out (it is up already, or may be), or null when it may be sent. */
const singleBlocker = async (run: Run, caption: string): Promise<Outcome | null> => {
  const done = await existing(run, 0);
  if (done?.status === "posted") {
    return finish(run, done.tweetId ?? "", done.url ?? null, "posted");
  }
  if (done) {
    return fail(
      run,
      "An earlier attempt may have reached X (unknown outcome). Check X before retrying.",
    );
  }
  const dup = await sameCaption(run, caption);
  if (dup?.status === "posted") {
    return finish(
      run,
      dup.tweetId ?? "",
      dup.url ?? null,
      "already posted (same caption), not posted again",
    );
  }
  if (dup) {
    return fail(
      run,
      "The same caption may already be on X (an earlier attempt had an unknown outcome). Not posted again. Check X.",
    );
  }
  return null;
};

/** Upload the post's media (reusing a saved upload); an outcome instead when X is still processing it. */
const singleMedia = async (
  run: Run,
  media: Json | undefined,
): Promise<{ mediaIds: string[] } | { outcome: Outcome }> => {
  const { deps, request } = run;
  if (!media) {
    return { mediaIds: [] };
  }
  await progress(run, "Uploading media to X");
  let mediaIds: string[];
  try {
    mediaIds = [await mediaIdFor(run, String(media), request.xMediaIds?.[0] ?? null)];
  } catch (error) {
    if (error instanceof XMediaPending) {
      const outcome = await waitForMedia(run, () =>
        deps.backend.mutation(api.publisher.saveMediaIds, {
          id: request.id,
          ids: [error.mediaId],
        }),
      );
      return { outcome };
    }
    throw error;
  }
  await deps.backend.mutation(api.publisher.saveMediaIds, { id: request.id, ids: mediaIds });
  return { mediaIds };
};

const postSingle = async (run: Run): Promise<Outcome> => {
  const { deps, request } = run;
  const payload = record(request.payload);
  const caption = String(payload.caption ?? "").trim();
  if (!caption) {
    return fail(run, "caption is empty");
  }
  const blocked = await singleBlocker(run, caption);
  if (blocked) {
    return blocked;
  }
  const media = await singleMedia(run, payload.media);
  if ("outcome" in media) {
    return media.outcome;
  }
  const go = await commit(
    run,
    0,
    caption,
    isNumber(payload.num) ? payload.num : null,
    "Sending to X",
  );
  if (go !== "go") {
    return go;
  }
  const posted = await send(run, 0, {
    mediaIds: media.mediaIds,
    quoteTweetId: quoteTweetId(payload.quoteUrl),
    text: caption,
  });
  return finish(
    run,
    posted.id,
    posted.url,
    deps.x.dryRun ? `Dry run: nothing sent to X (${posted.id})` : "posted",
  );
};

// ---- a thread ----
interface WantPart {
  itemId: string | null;
  num: number | null;
  text: string;
}

const threadPartMedia = async (
  run: Run,
  prog: ThreadPart[],
  index: number,
  total: number,
  save: () => Promise<void>,
): Promise<{ mediaIds: string[] } | { outcome: Outcome }> => {
  const part = prog[index];
  if (!part?.itemId) {
    return { mediaIds: [] };
  }
  const key = await run.deps.backend.query(api.publisher.itemMedia, { itemId: part.itemId });
  if (!key) {
    return { mediaIds: [] };
  }
  await progress(run, `Uploading media for part ${index + 1} of ${total}`);
  try {
    const id = await mediaIdFor(run, key, part.media?.id ?? null);
    part.media = { at: new Date(nowMs()).toISOString(), id };
    await save();
    return { mediaIds: [id] };
  } catch (error) {
    if (error instanceof XMediaPending) {
      part.media = { at: new Date(nowMs()).toISOString(), id: error.mediaId };
      return { outcome: await waitForMedia(run, save) };
    }
    throw error;
  }
};

type PartStep =
  | { outcome: Outcome }
  | { posted: { id: string; url: string | null } }
  | { skip: true };

/** One thread being posted: the run, the wanted parts, their saved progress, and how to save it. */
interface ThreadRun {
  prog: ThreadPart[];
  run: Run;
  save: () => Promise<void>;
  want: WantPart[];
}

/** The thread's parts as threads.act stored them in the request payload. */
const wantParts = (value: Json | undefined): WantPart[] =>
  (isList(value) ? value : []).map((part) => {
    const fields = record(part);
    return {
      itemId: isText(fields.itemId) ? fields.itemId : null,
      num: isNumber(fields.num) ? fields.num : null,
      text: String(fields.text ?? ""),
    };
  });

/** What stops this part from being sent now (or that it is already up), or null when it may go out. */
const partBlocker = async (
  { prog, run, save }: ThreadRun,
  index: number,
  part: WantPart,
  ofN: string,
): Promise<PartStep | null> => {
  const previous = prog[index - 1];
  if (index && !previous?.tweetId) {
    return {
      outcome: await fail(
        run,
        `Part ${index} has no post id, so part ${index + 1} can't reply to it. Check X. ${ofN}.`,
      ),
    };
  }
  if (nowMs() > run.deadline - SAFETY_MS) {
    return { outcome: await requeue(run, nowMs(), `${ofN}, continuing`, true) };
  }
  const done = await existing(run, index);
  if (done?.status === "posted") {
    prog[index] = {
      ...prog[index],
      itemId: part.itemId,
      text: part.text,
      tweetId: done.tweetId ?? null,
      url: done.url ?? null,
    };
    await save();
    return { skip: true };
  }
  if (done) {
    return {
      outcome: await fail(
        run,
        `Part ${index + 1} may already be on X (unknown outcome). Check X before retrying. ${ofN}.`,
      ),
    };
  }
  if (index === 0) {
    const dup = await sameCaption(run, part.text);
    if (dup) {
      const what =
        dup.status === "posted"
          ? `already went out${dup.url ? ` as ${dup.url}` : ""}`
          : "may already be on X (unknown outcome)";
      return { outcome: await fail(run, `The first post's text ${what}. Not posted again.`) };
    }
  }
  return null;
};

const postPart = async (thread: ThreadRun, index: number): Promise<PartStep> => {
  const { prog, run, save, want } = thread;
  const total = want.length;
  const upCount = prog.filter((part) => part.tweetId).length;
  const ofN = `${upCount} of ${total} posted`;
  const part = want[index];
  const previous = prog[index - 1];
  if (!part) {
    return { skip: true };
  }
  const blocked = await partBlocker(thread, index, part, ofN);
  if (blocked) {
    return blocked;
  }
  try {
    const media = await threadPartMedia(run, prog, index, total, save);
    if ("outcome" in media) {
      return { outcome: media.outcome };
    }
    const go = await commit(
      run,
      index,
      part.text,
      part.num,
      `Sending part ${index + 1} of ${total} to X`,
    );
    if (go !== "go") {
      return { outcome: go };
    }
    return {
      posted: await send(run, index, {
        inReplyTo: index ? (previous?.tweetId ?? null) : null,
        mediaIds: media.mediaIds,
        text: part.text,
      }),
    };
  } catch (error) {
    return { outcome: await handleError(run, error, `Stopped at part ${index + 1}, ${ofN}. `) };
  }
};

/**
 * Post the parts from `index` on, strictly one after another: each part goes out only after the one before it is up
 * (it replies to it). Resolves to an outcome when the run stops early, or null once every part is up.
 */
const postPartsFrom = async (
  thread: ThreadRun,
  index: number,
  saveUrl: (url: string | null) => Promise<void>,
): Promise<Outcome | null> => {
  const { prog, run, want } = thread;
  if (index >= want.length) {
    return null;
  }
  if (!prog[index]?.tweetId) {
    const step = await postPart(thread, index);
    if ("outcome" in step) {
      return step.outcome;
    }
    if ("posted" in step) {
      prog[index] = {
        ...prog[index],
        itemId: want[index]?.itemId ?? null,
        text: want[index]?.text ?? "",
        tweetId: step.posted.id,
        url: step.posted.url,
      };
      await saveUrl(prog[0]?.url ?? null);
      await run.deps.backend.mutation(api.publisher.partPosted, {
        id: run.request.id,
        result: `Posted ${index + 1} of ${want.length}`,
        xTweetId: prog[0]?.tweetId ?? null,
      });
    }
  }
  return postPartsFrom(thread, index + 1, saveUrl);
};

const postThread = async (run: Run): Promise<Outcome> => {
  const { deps, request } = run;
  const want = wantParts(record(request.payload).parts);
  const thread = await deps.backend.mutation(api.publisher.threadStart, { requestId: request.id });
  if (!thread) {
    return fail(run, "the thread is gone");
  }
  const total = want.length;
  if (!total) {
    return fail(run, "the thread has no posts");
  }
  const prog: ThreadPart[] = want.map((part, index) => ({
    ...thread.parts[index],
    itemId: part.itemId,
    text: part.text,
  }));
  const save = async (url?: string | null) => {
    const args = { parts: prog, threadId: thread.id };
    await deps.backend.mutation(
      api.publisher.threadSave,
      url === undefined ? args : { ...args, url },
    );
  };
  const stopped = await postPartsFrom({ prog, run, save: () => save(), want }, 0, save);
  if (stopped) {
    return stopped;
  }
  return finish(
    run,
    prog[0]?.tweetId ?? "",
    prog[0]?.url ?? null,
    deps.x.dryRun ? `Dry run: ${total} posts, nothing sent to X` : `${total} posts in the thread`,
  );
};

/**
 * Auto-scheduled posts keep their spacing even if something went out after they were scheduled ("Post now", a manual
 * time), and a post the cron reaches long after its slot, outside the window, waits for the next slot instead of
 * going out at night.
 */
const respace = async (deps: PublishDeps, request: Request & { threadStarted: boolean }) => {
  // finishing a started thread never waits
  if (request.scheduleMode !== "auto" || request.threadStarted) {
    return false;
  }
  const { lastPosted, occupied, window } = await scheduleState(deps.backend, request.id);
  const at = nowMs();
  const tooClose = lastPosted > 0 && at - lastPosted < window.spacingMs;
  const lateAtNight = !inWindow(at, window) && at - (request.runAt ?? at) > 60 * 60_000;
  if (!tooClose && !lateAtNight) {
    return false;
  }
  const slot = nextSlot({ after: at, occupied, window });
  const why = tooClose
    ? `another post went out ${Math.round((at - lastPosted) / 60_000)} min ago`
    : "its slot passed outside hot hours";
  return deps.backend.mutation(api.publisher.respace, { id: request.id, runAt: slot, why });
};

export const publishOne = async (
  deps: PublishDeps,
  id: string,
  deadline = nowMs() + 240_000,
): Promise<Outcome> => {
  const pre = await deps.backend.query(api.publisher.request, { id });
  if (pre?.status !== "queued") {
    return "busy";
  }
  if (await respace(deps, pre)) {
    return "rescheduled";
  }
  const token = randomUUID();
  const request = await deps.backend.mutation(api.publisher.claim, { id, token });
  if (!request) {
    return "busy";
  }
  const run: Run = { deadline, deps, request, token };
  try {
    return request.kind === "thread" ? await postThread(run) : await postSingle(run);
  } catch (error) {
    deps.log?.("publish error", {
      error: error instanceof Error ? error.message : String(error),
      id,
    });
    return handleError(run, error, "");
  }
};

export const sweepStale = ({ backend }: Pick<PublishDeps, "backend">) =>
  backend.mutation(api.publisher.sweepStale, {});

interface Ran {
  id: string;
  outcome: Outcome;
}

/** Publish the due requests one at a time, in order, until the time budget runs low. */
const publishEach = async (
  deps: PublishDeps,
  ids: string[],
  deadline: number,
  ran: Ran[] = [],
): Promise<Ran[]> => {
  const [id, ...rest] = ids;
  if (id === undefined || nowMs() > deadline - SAFETY_MS) {
    return ran;
  }
  const outcome = await publishOne(deps, id, deadline);
  return publishEach(deps, rest, deadline, [...ran, { id, outcome }]);
};

export const publishDue = async (
  deps: PublishDeps,
  {
    deadline = nowMs() + 240_000,
    limit = 10,
    onlyId,
  }: { deadline?: number; limit?: number; onlyId?: string } = {},
) => {
  await sweepStale(deps);
  const args = { limit };
  const due = await deps.backend.query(api.publisher.dueIds, onlyId ? { ...args, onlyId } : args);
  const ran = await publishEach(deps, due, deadline);
  await deps.backend.mutation(api.publisher.recordRun, {
    info: { dryRun: deps.x.dryRun, last: ran.slice(0, 5), ran: ran.length },
  });
  return ran;
};
