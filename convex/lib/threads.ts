// Threads: several pieces drafted, edited and posted as one X thread.
// threads.parts is the source of truth for order and text: [{itemId|null, text}]. A thread is independent of its pieces:
// they stay in the feed, a thread's post/skip writes no decisions for them, and a piece can sit in several threads.
// items.threadId only points at the newest thread using the piece, for the card's tag.
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type { Cfg } from "./config";
import { filled, iso, itemDoc, itemsById, newId, now, refKeys, threadDoc, threadOut } from "./db";
import type { Thread } from "./db";
import type { Refused } from "./effect/errors";
import { read, write } from "./effect/services";
import type { Reader, Writer } from "./effect/services";
import { refuse } from "./errors";
import { editNote, emitThread, previousTime } from "./feed";
import { fieldOf, isJsonList, Loose, LooseStruct, numberOf, stringOf, Text, textOf } from "./json";
import type { Json, JsonObject } from "./json";
import { cancelRequest, newRequest } from "./requests";
import { resolveWhen } from "./schedule/when";
import type { WhenMode } from "./schedule/when";
import { xLength } from "./text";

export const MAX_PARTS = 25;

type Part = Thread["parts"][number];

/** POST /api/thread: `{ action, id, ... }` (the owner) or the agent's `{ id, title, batch, parts }`. */
export const ThreadBody = LooseStruct({
  action: Loose,
  batch: Loose,
  id: Text(),
  images: Loose,
  itemId: Loose,
  itemIds: Loose,
  note: Loose,
  parts: Loose,
  prev: Loose,
  scheduleAt: Loose,
  title: Loose,
  undo: Loose,
  when: Loose,
});
type ThreadFields = typeof ThreadBody.Type;

/** The piece a part names, or null for a text-only part. */
const partItemId = (part: Json) => {
  const itemId = fieldOf(part, "itemId");
  return Predicate.isTruthy(itemId) ? stringOf(itemId) : null;
};

/** Clean incoming parts. Any synced piece may be used, decided or not, in any number of threads. */
const cleanParts = Effect.fn("Threads.cleanParts")(function* (
  raw: Json | undefined,
  captionMax: number,
) {
  if (!isJsonList(raw) || raw.length === 0) {
    return yield* refuse("a thread needs at least one post");
  }
  if (raw.length > MAX_PARTS) {
    return yield* refuse(`${MAX_PARTS} posts at most`);
  }
  const byId = yield* itemsById(raw.map(partItemId));
  const seen = new Set<string>();
  const parts: Part[] = [];
  for (const part of raw) {
    const itemId = partItemId(part);
    const text = textOf(fieldOf(part, "text"), 25_001);
    if (xLength(text) > captionMax) {
      return yield* refuse(`a post is over ${captionMax.toLocaleString("en-US")} characters`);
    }
    if (itemId !== null) {
      const item = byId.get(itemId);
      if (item === undefined) {
        return yield* refuse(`unknown piece ${itemId}`);
      }
      if (seen.has(itemId)) {
        return yield* refuse(`#${item.num ?? ""} is in the thread twice`);
      }
      seen.add(itemId);
    }
    parts.push({ itemId, text });
  }
  return parts;
});

const setThreadOnItems = Effect.fn("Threads.setThreadOnItems")(function* (
  ids: readonly string[],
  threadId: string | null,
  onlyIf?: string,
) {
  yield* Effect.forEach(
    ids,
    (id) =>
      Effect.gen(function* () {
        const item = yield* itemDoc(id);
        if (item !== null && (onlyIf === undefined || item.threadId === onlyIf)) {
          yield* write((ctx) => ctx.db.patch(item._id, { threadId }));
        }
      }),
    { discard: true },
  );
});

const pieceIds = (parts: readonly Part[]) => parts.map((part) => part.itemId).filter(filled);

const writeParts = Effect.fn("Threads.writeParts")(function* (
  thread: Thread,
  parts: Part[],
  title: string | null,
) {
  const old = pieceIds(thread.parts);
  const keep = new Set(pieceIds(parts));
  const patch = { parts, updatedAt: yield* now, version: thread.version + 1 };
  yield* write((ctx) => ctx.db.patch(thread._id, title === null ? patch : { ...patch, title }));
  yield* setThreadOnItems(
    old.filter((id) => !keep.has(id)),
    null,
    thread.id,
  );
  yield* setThreadOnItems([...keep], thread.id);
});

const cleanTitle = (value: Json | undefined) =>
  Predicate.isTruthy(value) ? stringOf(value).slice(0, 200) : null;

const reload = Effect.fn("Threads.reload")(function* (id: string) {
  const thread = yield* threadDoc(id);
  return thread === null ? null : yield* threadOut(thread);
});

const makeThread = Effect.fn("Threads.make")(function* (body: ThreadFields) {
  // The pieces you picked, in the order given, each with its own caption as the starting text.
  const picked = isJsonList(body.itemIds) && body.itemIds.length > 0 ? body.itemIds : [body.itemId];
  const ids = [
    ...new Set(picked.map(stringOf).filter((id) => id !== "" && id !== "undefined")),
  ].slice(0, MAX_PARTS);
  if (ids.length === 0) {
    return yield* refuse("pick at least one piece");
  }
  const byId = yield* itemsById(ids);
  const missing = ids.find((id) => !byId.has(id));
  if (missing !== undefined) {
    return yield* refuse(`unknown piece ${missing}`);
  }
  const first = byId.get(ids[0] ?? "");
  const id = yield* newId;
  const at = yield* now;
  const title = Predicate.isTruthy(body.title) ? stringOf(body.title) : (first?.batch ?? "");
  yield* write((ctx) =>
    ctx.db.insert("threads", {
      batch: first?.batch ?? null,
      createdAt: at,
      id,
      parts: ids.map((itemId) => ({ itemId, text: byId.get(itemId)?.caption ?? "" })),
      status: "draft",
      title: (title === "" ? "Thread" : title).slice(0, 200),
      updatedAt: at,
      version: 1,
    }),
  );
  yield* setThreadOnItems(ids, id);
  return { ok: true as const, thread: yield* reload(id) };
});

const deferThread = Effect.fn("Threads.defer")(function* (thread: Thread, body: ThreadFields) {
  // Undo of Later puts back the deferral time the app remembered (or none); Later itself defers to now.
  const at = yield* now;
  const value = Predicate.isTruthy(body.undo) ? previousTime(body.prev) : at;
  yield* write((ctx) => ctx.db.patch(thread._id, { deferredAt: value, updatedAt: at }));
  return { deferred: iso(value), ok: true as const };
});

const splitThread = Effect.fn("Threads.split")(function* (thread: Thread) {
  yield* setThreadOnItems(pieceIds(thread.parts), null, thread.id);
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(thread._id, { status: "split", updatedAt: at }));
  return { ok: true as const };
});

const editThread = Effect.fn("Threads.edit")(function* (
  thread: Thread,
  body: ThreadFields,
  cfg: Cfg,
) {
  const images = refKeys(body.images);
  const note = editNote(body.note, images);
  if (note === "") {
    return yield* refuse("describe the edit");
  }
  const base = { text: note, thread: thread.id, title: thread.title ?? null };
  const payload: JsonObject = images.length > 0 ? { ...base, images } : base;
  const requestId = yield* newRequest({ itemId: null, kind: "edit", payload });
  yield* emitThread(
    "regeneration_requested",
    thread.id,
    { note, requestId, status: "queued" },
    cfg,
  );
  return { ok: true as const, relay: true, requestId };
});

const postThread = Effect.fn("Threads.post")(function* (
  thread: Thread,
  body: ThreadFields,
  cfg: Cfg,
) {
  const parts = yield* cleanParts(body.parts ?? thread.parts, cfg.captionMax);
  if (parts.some((part) => part.text.trim() === "" && part.itemId === null)) {
    return yield* refuse("a text post is empty");
  }
  if ((parts[0]?.text.trim() ?? "") === "") {
    return yield* refuse("the first post needs text");
  }
  const when = yield* resolveWhen({ scheduleAt: body.scheduleAt, when: body.when }, cfg);
  yield* writeParts(thread, parts, cleanTitle(body.title));
  const byId = yield* itemsById(parts.map((part) => part.itemId));
  const payloadParts = parts.map((part) => ({
    itemId: part.itemId,
    num: part.itemId === null ? null : (byId.get(part.itemId)?.num ?? null),
    text: part.text.trim(),
  }));
  const requestId = yield* newRequest({
    itemId: null,
    kind: "thread",
    payload: {
      caption: payloadParts[0]?.text ?? "",
      parts: payloadParts,
      threadId: thread.id,
      title: thread.title ?? null,
    },
    runAt: when.runAt,
    scheduleMode: when.mode,
  });
  // No decisions for the pieces: posting a thread leaves each piece's own card in the feed.
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(thread._id, { requestId, status: "queued", updatedAt: at }));
  const status = when.mode === "now" ? "queued" : "scheduled";
  yield* emitThread(
    "piece_approved",
    thread.id,
    { requestId, runAt: iso(when.runAt), status },
    cfg,
  );
  return { ok: true as const, requestId, runAt: iso(when.runAt), when: when.mode };
});

const saveThread = Effect.fn("Threads.save")(function* (
  thread: Thread,
  body: ThreadFields,
  cfg: Cfg,
) {
  const parts = yield* cleanParts(body.parts, cfg.captionMax);
  yield* writeParts(thread, parts, cleanTitle(body.title));
  return { ok: true as const, thread: yield* reload(thread.id) };
});

const skipThread = Effect.fn("Threads.skip")(function* (thread: Thread, cfg: Cfg) {
  // the pieces keep their own cards
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(thread._id, { status: "skipped", updatedAt: at }));
  yield* emitThread("piece_rejected", thread.id, { status: "skipped" }, cfg);
  return { ok: true as const };
});

const draftAction = Effect.fn("Threads.draftAction")(function* (
  thread: Thread,
  body: ThreadFields,
  cfg: Cfg,
) {
  const { action } = body;
  if (action === "save") {
    return yield* saveThread(thread, body, cfg);
  }
  if (action === "defer") {
    return yield* deferThread(thread, body);
  }
  if (action === "split") {
    return yield* splitThread(thread);
  }
  if (action === "skip") {
    return yield* skipThread(thread, cfg);
  }
  if (action === "edit") {
    return yield* editThread(thread, body, cfg);
  }
  if (action === "post") {
    return yield* postThread(thread, body, cfg);
  }
  return yield* refuse("unknown action");
});

/** The owner's actions on a drafted thread (and making one from picked pieces). */
/** What a thread action answers: every field one of the actions sets. */
export interface ThreadActed {
  readonly deferred?: string | null;
  readonly of?: number;
  readonly ok: true;
  readonly relay?: boolean;
  readonly requestId?: string;
  readonly runAt?: string | null;
  readonly stopped?: boolean;
  readonly thread?: Effect.Success<ReturnType<typeof threadOut>> | null;
  readonly up?: number;
  readonly when?: WhenMode;
}

export const threadAction = Effect.fn("Threads.action")(function* (
  body: ThreadFields,
  cfg: Cfg,
): Effect.fn.Return<ThreadActed, Refused, Reader | Writer> {
  if (body.action === "make") {
    return yield* makeThread(body);
  }
  const thread = yield* threadDoc(body.id);
  if (thread === null) {
    return yield* refuse("unknown thread", 404);
  }
  if (body.action === "undoskip") {
    if (thread.status !== "skipped") {
      return yield* refuse("thread is not skipped", 409);
    }
    const at = yield* now;
    yield* write((ctx) => ctx.db.patch(thread._id, { status: "draft", updatedAt: at }));
    return { ok: true as const };
  }
  if (body.action === "undopost") {
    if (!filled(thread.requestId)) {
      return yield* refuse("nothing to undo", 409);
    }
    return yield* cancelRequest(thread.requestId);
  }
  if (thread.status !== "draft") {
    return yield* refuse(`thread is already ${thread.status}`, 409);
  }
  return yield* draftAction(thread, body, cfg);
});

/** A part the agent named by piece number that isn't synced yet. */
interface SkippedPart {
  readonly num: Json;
  readonly why: string;
}

const pieceByNum = (value: Json) => {
  const num = numberOf(value);
  return Number.isFinite(num)
    ? read((ctx) =>
        ctx.db
          .query("items")
          .withIndex("byNum", (q) => q.eq("num", num))
          .first(),
      )
    : Effect.succeed(null);
};

/** The agent's parts by piece number, as parts by item id, and the numbers not in the feed yet. */
const partsByNum = Effect.fn("Threads.partsByNum")(function* (want: readonly Json[]) {
  const found = yield* Effect.forEach(
    want,
    (part) => {
      const num = fieldOf(part, "num");
      return num === null || num === undefined ? Effect.succeed(null) : pieceByNum(num);
    },
    { concurrency: "unbounded" },
  );
  const skipped: SkippedPart[] = [];
  const raw: Json[] = [];
  for (const [index, part] of want.entries()) {
    const num = fieldOf(part, "num");
    const text = fieldOf(part, "text") ?? null;
    const item = found[index];
    if (num === null || num === undefined) {
      raw.push({ itemId: null, text });
    } else if (item === null || item === undefined) {
      skipped.push({ num, why: "not in the feed yet" });
    } else {
      raw.push({ itemId: item.id, text });
    }
  }
  return { raw, skipped };
});

const THREAD_ID = /^[\w.-]{1,80}$/u;

/** Agent: create or replace a drafted thread. Parts name pieces by number. Pieces not yet synced are returned as `skipped`. */
export const agentThread = Effect.fn("Threads.agentPut")(function* (body: ThreadFields, cfg: Cfg) {
  const id = body.id.trim();
  if (!THREAD_ID.test(id)) {
    return yield* refuse("bad thread id");
  }
  const { raw, skipped } = yield* partsByNum(isJsonList(body.parts) ? body.parts : []);
  const existing = yield* threadDoc(id);
  if (existing !== null && existing.status !== "draft") {
    return yield* refuse(`thread is already ${existing.status}`, 409);
  }
  // no empty ghost card when nothing is published yet
  if (existing === null && raw.length === 0) {
    return yield* refuse("a thread needs at least one post");
  }
  const parts = yield* cleanParts(raw, cfg.captionMax);
  if (existing === null) {
    const at = yield* now;
    yield* write((ctx) =>
      ctx.db.insert("threads", {
        batch:
          body.batch === null || body.batch === undefined
            ? null
            : stringOf(body.batch).slice(0, 200),
        createdAt: at,
        id,
        parts: [],
        status: "draft",
        title: cleanTitle(body.title) ?? "Thread",
        updatedAt: at,
        version: 1,
      }),
    );
  }
  const thread = existing ?? (yield* threadDoc(id));
  if (thread !== null) {
    yield* writeParts(thread, parts, cleanTitle(body.title));
  }
  return { id, ok: true as const, skipped, thread: yield* reload(id) };
});

/** Agent: split a drafted thread back into separate cards. Each piece keeps the text it had in the thread. */
export const agentThreadSplit = Effect.fn("Threads.agentSplit")(function* (id: string) {
  const thread = yield* threadDoc(id);
  if (thread === null) {
    return yield* refuse("unknown thread", 404);
  }
  if (thread.status !== "draft") {
    return yield* refuse(`thread is already ${thread.status}`, 409);
  }
  yield* Effect.forEach(
    thread.parts,
    (part) =>
      Effect.gen(function* () {
        const text = part.text.trim();
        const item = filled(part.itemId) && text !== "" ? yield* itemDoc(part.itemId) : null;
        if (item !== null) {
          yield* write((ctx) => ctx.db.patch(item._id, { caption: text }));
        }
      }),
    { discard: true },
  );
  return yield* splitThread(thread);
});

export const agentThreadGet = Effect.fn("Threads.agentGet")(function* (id: string) {
  const thread = yield* reload(id);
  return thread === null ? yield* refuse("unknown thread", 404) : { thread };
});
