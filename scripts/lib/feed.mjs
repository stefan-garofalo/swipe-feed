// @ts-check
// The `feed` commands: `parseFeed` reads the arguments into a command, `runFeed` runs it against the app.
import path from "node:path";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { absurd } from "effect/Function";
import * as Schema from "effect/Schema";
import { AgentApi } from "./agent-api.mjs";
import { CliFailure } from "./failure.mjs";
import { parseJson, readText, writeFile } from "./files.mjs";
import { newPiece, publishTargets } from "./pieces.mjs";
import { publishAndReport } from "./publish.mjs";
import {
  ClaimAnswer,
  isBlank,
  Ignored,
  LedgerAnswer,
  PendingAnswer,
  RejectionsAnswer,
  SettleAnswer,
  ThreadAnswer,
  ThreadFile,
  ThreadPutAnswer,
} from "./schemas.mjs";
import { piecesDir, ROOT } from "./settings.mjs";

/** @typedef {import("./api-failure.mjs").ApiFailure} ApiFailure */
/** @typedef {Schema.Schema.Type<typeof ThreadAnswer>["thread"]["parts"][number]} ThreadPart */

export const USAGE =
  'usage: feed new <slug> [--batch name] | publish <piece>... | --all | thread put <id> <file.json> | thread get <id> | pending | take <id> | ack <id> <status> [summary] | refs <id> | ledger [file] | rejections [--status open|settled|all] | settle <id>... [--note "..."]\n' +
  "  regeneration: read pending.card (note + numbered captions), put changePlan in meta.json, then publish.\n" +
  "  planning rule: praised/unmentioned parts = keep (same words, same slot); wording complaints = smallest edit; ambiguity = keep.";
const NEW_USAGE = "usage: feed new <slug> [--batch name]";
const ACK_USAGE = 'usage: feed ack <id> <working|done|failed> ["summary"]';
const REJECTIONS_USAGE = "usage: feed rejections [--status open|settled|all]";
const SETTLE_USAGE = 'usage: feed settle <id>... [--note "..."]';

/** `take` exits with this when the request was already taken or is not waiting. */
const NOT_CLAIMED = 3;

/**
 * @typedef {{ readonly _tag: "New", readonly slug: string, readonly batch: string | null | undefined }
 *   | { readonly _tag: "Publish", readonly targets: ReadonlyArray<string> }
 *   | { readonly _tag: "ThreadGet", readonly id: string }
 *   | { readonly _tag: "ThreadPut", readonly id: string, readonly file: string }
 *   | { readonly _tag: "Pending" }
 *   | { readonly _tag: "Take", readonly id: string }
 *   | { readonly _tag: "Ack", readonly id: string, readonly status: string, readonly summary: string | null }
 *   | { readonly _tag: "Refs", readonly id: string, readonly keys: ReadonlyArray<string> }
 *   | { readonly _tag: "Ledger", readonly file: string | null }
 *   | { readonly _tag: "Rejections", readonly status: string }
 *   | { readonly _tag: "Settle", readonly ids: ReadonlyArray<string>, readonly note: string | undefined }} FeedCommand
 */

/**
 * @param {string} message the usage line
 * @returns {Effect.Effect<never, CliFailure>} the failure `feed` prints
 */
const usage = (message) => Effect.fail(new CliFailure({ message }));

/**
 * @param {string | undefined} arg an argument
 * @returns {arg is string} true when it is there and not empty (the old CLI tested arguments for truth)
 */
const given = (arg) => arg !== undefined && arg !== "";

/**
 * @param {ReadonlyArray<string>} rest the arguments after `thread`
 * @returns {Effect.Effect<FeedCommand, CliFailure>} `thread get` or `thread put`
 */
const parseThread = ([action, id, file]) => {
  if (!given(id)) {
    return usage(USAGE);
  }
  if (action === "get") {
    return Effect.succeed({ _tag: "ThreadGet", id });
  }
  if (action === "put") {
    return given(file) ? Effect.succeed({ _tag: "ThreadPut", file, id }) : usage(USAGE);
  }
  return usage(USAGE);
};

/**
 * @param {ReadonlyArray<string>} rest the arguments after `rejections`
 * @returns {Effect.Effect<FeedCommand, CliFailure>} `rejections`, open ones by default
 */
const parseRejections = (rest) => {
  const at = rest.indexOf("--status");
  if (at === -1) {
    return Effect.succeed({ _tag: "Rejections", status: "open" });
  }
  const status = rest[at + 1];
  return given(status) ? Effect.succeed({ _tag: "Rejections", status }) : usage(REJECTIONS_USAGE);
};

/**
 * @param {ReadonlyArray<string>} rest the arguments after `settle`
 * @returns {Effect.Effect<FeedCommand, CliFailure>} `settle`: every argument but `--note` and its value is an id
 */
const parseSettle = (rest) => {
  const at = rest.indexOf("--note");
  const note = at === -1 ? undefined : rest[at + 1];
  if (at !== -1 && note === undefined) {
    return usage(SETTLE_USAGE);
  }
  const ids = rest.filter((arg, index) => arg !== "--note" && (at === -1 || index !== at + 1));
  return ids.length === 0 ? usage(SETTLE_USAGE) : Effect.succeed({ _tag: "Settle", ids, note });
};

/**
 * Reads `feed`'s arguments. A wrong one fails with the usage line the old CLI printed.
 * @param {ReadonlyArray<string>} argv the arguments after `feed`
 * @returns {Effect.Effect<FeedCommand, CliFailure>} the command to run
 */
export const parseFeed = (argv) => {
  const [command, ...rest] = argv;
  const [first, second, third] = rest;
  switch (command) {
    case "new": {
      return given(first)
        ? Effect.succeed({ _tag: "New", batch: second === "--batch" ? third : null, slug: first })
        : usage(NEW_USAGE);
    }
    case "publish": {
      return Effect.succeed({ _tag: "Publish", targets: rest });
    }
    case "thread": {
      return parseThread(rest);
    }
    case "pending": {
      return Effect.succeed({ _tag: "Pending" });
    }
    case "take": {
      return given(first) ? Effect.succeed({ _tag: "Take", id: first }) : usage(USAGE);
    }
    case "ack": {
      return given(first) && given(second)
        ? Effect.succeed({
            _tag: "Ack",
            id: first,
            status: second,
            summary: given(third) ? third : null,
          })
        : usage(ACK_USAGE);
    }
    case "refs": {
      return Effect.succeed({ _tag: "Refs", id: first ?? "", keys: rest.slice(1) });
    }
    case "ledger": {
      return Effect.succeed({ _tag: "Ledger", file: given(first) ? first : null });
    }
    case "rejections": {
      return parseRejections(rest);
    }
    case "settle": {
      return parseSettle(rest);
    }
    default: {
      return usage(USAGE);
    }
  }
};

/**
 * A thread part as `feed thread put` takes it back: `num` only when set, `url` only when there is one.
 * @param {ThreadPart} part a part from the app
 * @returns {{ readonly num?: number, readonly text: string, readonly url?: string }} the part to print
 */
const partOut = ({ num, text, url }) => {
  const head = num === null || num === undefined ? { text } : { num, text };
  return url === null || url === undefined || url === "" ? head : { ...head, url };
};

/**
 * @param {string} file the thread file
 * @returns {(failure: { readonly message: string }) => CliFailure} a failure naming the file
 */
const inFile = (file) => (failure) => new CliFailure({ message: `${file}: ${failure.message}` });

/** @typedef {Effect.Effect<number, CliFailure | ApiFailure, AgentApi>} Run */

/**
 * `feed new`: makes the next `pieces/NNN-slug/` and prints its name.
 * @param {string} slug the name after the number
 * @param {string | null | undefined} batch the batch for meta.json
 * @returns {Run} exit code 0
 */
const runNew = (slug, batch) =>
  Effect.gen(function* () {
    yield* Console.log(yield* newPiece(yield* piecesDir, slug, batch));
    return 0;
  });

/**
 * `feed publish`: checks, uploads and puts the drafts in the app (posts nothing).
 * @param {ReadonlyArray<string>} targets pieces by path, name or number, or `--all`
 * @returns {Run} exit code 0
 */
const runPublish = (targets) =>
  Effect.gen(function* () {
    const dirs = yield* publishTargets(yield* piecesDir, targets);
    if (dirs.length === 0) {
      return yield* new CliFailure({ message: USAGE });
    }
    yield* publishAndReport(dirs);
    return 0;
  });

/**
 * `feed thread get`: prints a drafted thread, with the edits made in the app, as a thread file.
 * @param {string} id the thread id
 * @returns {Run} exit code 0
 */
const runThreadGet = (id) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const { thread } = yield* api.call(
      { method: "GET", path: `/api/agent/thread/${encodeURIComponent(id)}` },
      ThreadAnswer,
    );
    const out = {
      batch: thread.batch,
      parts: thread.parts.map(partOut),
      status: thread.status,
      title: thread.title,
    };
    yield* Console.log(JSON.stringify(out, null, 1));
    return 0;
  });

/**
 * `feed thread put`: drafts a thread as one card from a `{title, batch, parts: [{num, text}]}` file.
 * @param {string} id the thread id
 * @param {string} file the thread file
 * @returns {Run} exit code 0
 */
const runThreadPut = (id, file) =>
  Effect.gen(function* () {
    const thread = yield* readText(file).pipe(
      Effect.flatMap(parseJson),
      Effect.flatMap(Schema.decodeUnknownEffect(ThreadFile)),
      Effect.mapError(inFile(file)),
    );
    const parts = thread.parts ?? [];
    if (parts.length === 0) {
      return yield* new CliFailure({ message: "a thread needs parts: [{num, text}]" });
    }
    const empty = parts.flatMap((part, index) =>
      (isBlank(part.text) || String(part.text).trim() === "") &&
      (part.num === null || part.num === undefined)
        ? [`part ${index + 1} is empty`]
        : [],
    );
    if (empty.length > 0) {
      return yield* new CliFailure({ message: empty.join("\n") });
    }
    const api = yield* AgentApi;
    const answer = yield* api.call(
      {
        body: { batch: thread.batch, id, parts, title: thread.title },
        method: "POST",
        path: "/api/agent/thread",
      },
      ThreadPutAnswer,
    );
    if (answer.skipped !== undefined && answer.skipped.length > 0) {
      yield* Console.log(`left out (publish these first): ${JSON.stringify(answer.skipped)}`);
    }
    yield* Console.log(
      `feed: thread ${id} is in the app as one card, ${answer.thread.parts.length} posts`,
    );
    return 0;
  });

/**
 * `feed pending`: prints each waiting edit or batch request as one JSON line.
 * @returns {Run} exit code 0
 */
const runPending = () =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const { requests } = yield* api.call(
      { method: "GET", path: "/api/agent/pending" },
      PendingAnswer,
    );
    for (const request of requests) {
      const { payload } = request;
      const thread = payload.thread ?? "";
      // The agent reads these lines: keep the field order stable (fromEntries keeps it).
      const line = Object.fromEntries([
        ["id", request.id],
        ["kind", request.kind],
        ["piece", request.num ?? (thread === "" ? null : `thread ${thread}`)],
        ["title", request.title ?? payload.title ?? ""],
        ["text", payload.text ?? ""],
        ["count", payload.count],
        ["images", request.images],
        ["planRequired", request.planRequired === true],
        ["card", request.card ?? null],
      ]);
      yield* Console.log(JSON.stringify(line));
    }
    if (requests.length === 0) {
      yield* Console.log("nothing waiting");
    }
    return 0;
  });

/**
 * `feed take`: claims a request so two agents don't both work on it.
 * @param {string} id the request id
 * @returns {Run} exit code 0, or 3 when it was taken already or is not waiting
 */
const runTake = (id) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const { ok } = yield* api.call(
      { body: { id }, method: "POST", path: "/api/agent/claim" },
      ClaimAnswer,
    );
    yield* Console.log(ok ? `claimed ${id}` : "already taken or not waiting");
    return ok ? 0 : NOT_CLAIMED;
  });

/**
 * `feed ack`: reports a request's progress.
 * @param {string} id the request id
 * @param {string} status working, done or failed
 * @param {string | null} summary a one-line result
 * @returns {Run} exit code 0
 */
const runAck = (id, status, summary) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    yield* api.call(
      { body: { id, result: summary, status }, method: "POST", path: "/api/agent/status" },
      Ignored,
    );
    yield* Console.log("ok", id, status);
    return 0;
  });

/**
 * `feed refs`: downloads a waiting request's reference images (or the keys given after the id) to `refs/<id>/`.
 * @param {string} id the request id
 * @param {ReadonlyArray<string>} givenKeys image keys from the command line
 * @returns {Run} exit code 0
 */
const runRefs = (id, givenKeys) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const { requests } = yield* api
      .call({ method: "GET", path: "/api/agent/pending" }, PendingAnswer)
      .pipe(Effect.catchTag("ApiFailure", () => Effect.succeed({ requests: [] })));
    const request = requests.find((candidate) => candidate.id === id);
    const keys = request === undefined ? givenKeys : (request.payload.images ?? []);
    if (keys.length === 0) {
      return yield* new CliFailure({
        message:
          request === undefined
            ? "request not waiting; pass the image keys after the id"
            : "that request has no reference images",
      });
    }
    yield* Effect.forEach(
      keys,
      (key, index) => {
        const ext = path.extname(key);
        const file = path.join(ROOT, "refs", id, `${index + 1}${ext === "" ? ".jpg" : ext}`);
        return Effect.flatMap(api.download(`/api/media/${key}`, file), Console.log);
      },
      { discard: true },
    );
    return 0;
  });

/**
 * `feed ledger`: what went out to X, as posted-ledger.json (analytics/lib/from_feed.py reads it).
 * @param {string | null} file where to write it; null prints it
 * @returns {Run} exit code 0
 */
const runLedger = (file) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const ledger = yield* api.call({ method: "GET", path: "/api/agent/ledger" }, LedgerAnswer);
    const text = JSON.stringify(ledger, null, 1);
    if (file === null) {
      yield* Console.log(text);
    } else {
      yield* writeFile(file, text);
      yield* Console.log(`wrote ${Object.keys(ledger).length} entries to ${file}`);
    }
    return 0;
  });

/**
 * `feed rejections`: prints each rejection reason with its card's context as one JSON line.
 * @param {string} status open, settled or all
 * @returns {Run} exit code 0
 */
const runRejections = (status) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const { rejections } = yield* api.call(
      { method: "GET", path: `/api/agent/rejections?status=${encodeURIComponent(status)}` },
      RejectionsAnswer,
    );
    for (const row of rejections) {
      const line = {
        batch: row.batch,
        caption: row.caption,
        createdAt: row.createdAt,
        id: row.id,
        itemId: row.itemId,
        num: row.num,
        reason: row.reason,
        settledAt: row.settledAt,
        settlementNote: row.settlementNote,
        status: row.status,
        title: row.title,
      };
      yield* Console.log(JSON.stringify(line));
    }
    if (rejections.length === 0) {
      yield* Console.log(`nothing ${status === "all" ? "recorded" : status}`);
    }
    return 0;
  });

/**
 * `feed settle`: marks rejection reasons settled.
 * @param {ReadonlyArray<string>} ids rejection ids or item ids
 * @param {string | undefined} note the settlement note
 * @returns {Run} exit code 0
 */
const runSettle = (ids, note) =>
  Effect.gen(function* () {
    const api = yield* AgentApi;
    const answer = yield* api.call(
      {
        body: note === undefined ? { ids } : { ids, note },
        method: "POST",
        path: "/api/agent/rejections/settle",
      },
      SettleAnswer,
    );
    const out = {
      alreadySettled: answer.alreadySettled,
      rejections: answer.rejections,
      settled: answer.settled,
    };
    yield* Console.log(JSON.stringify(out));
    return 0;
  });

/**
 * Runs one `feed` command.
 * @param {FeedCommand} command what to do
 * @returns {Run} the exit code
 */
export const runFeed = (command) => {
  switch (command._tag) {
    case "New": {
      return runNew(command.slug, command.batch);
    }
    case "Publish": {
      return runPublish(command.targets);
    }
    case "ThreadGet": {
      return runThreadGet(command.id);
    }
    case "ThreadPut": {
      return runThreadPut(command.id, command.file);
    }
    case "Pending": {
      return runPending();
    }
    case "Take": {
      return runTake(command.id);
    }
    case "Ack": {
      return runAck(command.id, command.status, command.summary);
    }
    case "Refs": {
      return runRefs(command.id, command.keys);
    }
    case "Ledger": {
      return runLedger(command.file);
    }
    case "Rejections": {
      return runRejections(command.status);
    }
    case "Settle": {
      return runSettle(command.ids, command.note);
    }
    default: {
      return absurd(command);
    }
  }
};

/**
 * `feed <command> ...`: reads the arguments and runs the command.
 */
export const feed = Effect.fn("feed")(
  /**
   * @param {ReadonlyArray<string>} argv the arguments after `feed`
   * @yields {Effect.Effect<unknown, CliFailure | ApiFailure, AgentApi>} each step
   * @returns {Effect.fn.Return<number, CliFailure | ApiFailure, AgentApi>} the exit code
   */
  function* (argv) {
    return yield* runFeed(yield* parseFeed(argv));
  },
);
