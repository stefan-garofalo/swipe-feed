// Threads: several pieces drafted, edited and posted as one X thread.
// threads.parts is the source of truth for order and text: [{itemId|null, text}]. A thread is independent of its pieces:
// they stay in the feed, a thread's post/skip writes no decisions for them, and a piece can sit in several threads.
// items.threadId only points at the newest thread using the piece, for the card's tag.
import { field, isList } from "../../src/lib/json";
import type { Json, JsonRecord } from "../../src/lib/json";
import type { MutationCtx } from "../_generated/server";
import { xLength } from "../../src/lib/x/text";
import type { Cfg, When } from "./config";
import { fail, iso, itemDoc, itemsById, refKeys, threadDoc, threadOut } from "./db";
import type { Ctx, Thread } from "./db";
import { emitThread } from "./feed";
import { cancelRequest, newRequest } from "./requests";

export const MAX_PARTS = 25;

type Part = Thread["parts"][number];
type Body = JsonRecord;

/** The piece a part names, or null for a text-only part. */
const partItemId = (part: Json) => {
  const itemId = field(part, "itemId");
  return itemId ? String(itemId) : null;
};

/** Clean incoming parts. Any synced piece may be used, decided or not, in any number of threads. */
const cleanParts = async (
  ctx: Ctx,
  raw: Json | undefined,
  captionMax: number,
): Promise<{ error: string } | { parts: Part[] }> => {
  if (!isList(raw) || !raw.length) {
    return { error: "a thread needs at least one post" };
  }
  if (raw.length > MAX_PARTS) {
    return { error: `${MAX_PARTS} posts at most` };
  }
  const list = raw;
  const byId = await itemsById(ctx, list.map(partItemId));
  const seen = new Set<string>();
  const parts: Part[] = [];
  for (const part of list) {
    const itemId = partItemId(part);
    const text = String(field(part, "text") ?? "").slice(0, 25_001);
    if (xLength(text) > captionMax) {
      return { error: `a post is over ${captionMax.toLocaleString("en-US")} characters` };
    }
    if (itemId) {
      const item = byId.get(itemId);
      if (!item) {
        return { error: `unknown piece ${itemId}` };
      }
      if (seen.has(itemId)) {
        return { error: `#${item.num ?? ""} is in the thread twice` };
      }
      seen.add(itemId);
    }
    parts.push({ itemId, text });
  }
  return { parts };
};

const setThreadOnItems = async (
  ctx: MutationCtx,
  ids: string[],
  threadId: string | null,
  onlyIf?: string,
) => {
  await Promise.all(
    ids.map(async (id) => {
      const item = await itemDoc(ctx, id);
      if (item && (onlyIf === undefined || item.threadId === onlyIf)) {
        await ctx.db.patch(item._id, { threadId });
      }
    }),
  );
};

const writeParts = async (
  ctx: MutationCtx,
  thread: Thread,
  parts: Part[],
  title: string | null,
) => {
  const old = thread.parts.map((part) => part.itemId).filter((id): id is string => Boolean(id));
  const keep = new Set(parts.map((part) => part.itemId).filter((id): id is string => Boolean(id)));
  const patch = { parts, updatedAt: Date.now(), version: thread.version + 1 };
  await ctx.db.patch(thread._id, title ? { ...patch, title } : patch);
  await setThreadOnItems(
    ctx,
    old.filter((id) => !keep.has(id)),
    null,
    thread.id,
  );
  await setThreadOnItems(ctx, [...keep], thread.id);
};

const cleanTitle = (value: Json | undefined) => (value ? String(value).slice(0, 200) : null);

const reload = async (ctx: Ctx, id: string) => {
  const thread = await threadDoc(ctx, id);
  return thread ? threadOut(ctx, thread) : null;
};

const makeThread = async (ctx: MutationCtx, body: Body) => {
  // The pieces you picked, in the order given, each with its own caption as the starting text.
  const picked = Array.isArray(body.itemIds) && body.itemIds.length ? body.itemIds : [body.itemId];
  const ids = [...new Set(picked.map(String).filter((id) => id && id !== "undefined"))].slice(
    0,
    MAX_PARTS,
  );
  if (!ids.length) {
    return fail("pick at least one piece");
  }
  const byId = await itemsById(ctx, ids);
  const missing = ids.find((id) => !byId.has(id));
  if (missing) {
    return fail(`unknown piece ${missing}`);
  }
  const first = byId.get(ids[0] ?? "");
  const id = crypto.randomUUID();
  const now = Date.now();
  await ctx.db.insert("threads", {
    batch: first?.batch ?? null,
    createdAt: now,
    id,
    parts: ids.map((itemId) => ({ itemId, text: byId.get(itemId)?.caption ?? "" })),
    status: "draft",
    title: String(body.title || first?.batch || "Thread").slice(0, 200),
    updatedAt: now,
    version: 1,
  });
  await setThreadOnItems(ctx, ids, id);
  return { ok: true as const, thread: await reload(ctx, id) };
};

/** Undo of Later puts back the deferral time the app remembered (or none); Later itself defers to now. */
const deferredAt = (body: Body) => {
  if (!body.undo) {
    return Date.now();
  }
  const prev = body.prev ? new Date(String(body.prev)).getTime() : Number.NaN;
  return Number.isNaN(prev) ? null : prev;
};

const deferThread = async (ctx: MutationCtx, thread: Thread, body: Body) => {
  const value = deferredAt(body);
  await ctx.db.patch(thread._id, { deferredAt: value, updatedAt: Date.now() });
  return { deferred: iso(value), ok: true as const };
};

const splitThread = async (ctx: MutationCtx, thread: Thread) => {
  const ids = thread.parts.map((part) => part.itemId).filter((id): id is string => Boolean(id));
  await setThreadOnItems(ctx, ids, null, thread.id);
  await ctx.db.patch(thread._id, { status: "split", updatedAt: Date.now() });
  return { ok: true as const };
};

const editThread = async (ctx: MutationCtx, thread: Thread, body: Body, cfg: Cfg) => {
  const images = refKeys(body.images);
  const note =
    String(body.note ?? "")
      .trim()
      .slice(0, 4000) || (images.length ? "(see the reference images)" : "");
  if (!note) {
    return fail("describe the edit");
  }
  const payload: JsonRecord = {
    text: note,
    thread: thread.id,
    title: thread.title ?? null,
  };
  if (images.length) {
    payload.images = images;
  }
  const requestId = await newRequest(ctx, { itemId: null, kind: "edit", payload });
  await emitThread(
    ctx,
    "regeneration_requested",
    thread.id,
    { note, requestId, status: "queued" },
    cfg,
  );
  return { ok: true as const, relay: true, requestId };
};

const postThread = async (
  ctx: MutationCtx,
  thread: Thread,
  body: Body,
  cfg: Cfg,
  when: When | undefined,
) => {
  const cleaned = await cleanParts(ctx, body.parts ?? thread.parts, cfg.captionMax);
  if ("error" in cleaned) {
    return fail(cleaned.error);
  }
  const { parts } = cleaned;
  if (parts.some((part) => !part.text.trim() && !part.itemId)) {
    return fail("a text post is empty");
  }
  if (!parts[0]?.text.trim()) {
    return fail("the first post needs text");
  }
  if (!when) {
    return fail("bad schedule time");
  }
  if ("error" in when) {
    return fail(when.error);
  }
  await writeParts(ctx, thread, parts, cleanTitle(body.title));
  const byId = await itemsById(
    ctx,
    parts.map((part) => part.itemId),
  );
  const payloadParts = parts.map((part) => ({
    itemId: part.itemId,
    num: part.itemId ? (byId.get(part.itemId)?.num ?? null) : null,
    text: part.text.trim(),
  }));
  const requestId = await newRequest(ctx, {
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
  await ctx.db.patch(thread._id, { requestId, status: "queued", updatedAt: Date.now() });
  const status = when.mode === "now" ? "queued" : "scheduled";
  await emitThread(
    ctx,
    "piece_approved",
    thread.id,
    { requestId, runAt: iso(when.runAt), status },
    cfg,
  );
  return { ok: true as const, requestId, runAt: iso(when.runAt), when: when.mode };
};

const draftAction = async (
  ctx: MutationCtx,
  thread: Thread,
  body: Body,
  cfg: Cfg,
  when: When | undefined,
) => {
  switch (body.action) {
    case "save": {
      const cleaned = await cleanParts(ctx, body.parts, cfg.captionMax);
      if ("error" in cleaned) {
        return fail(cleaned.error);
      }
      await writeParts(ctx, thread, cleaned.parts, cleanTitle(body.title));
      return { ok: true as const, thread: await reload(ctx, thread.id) };
    }
    case "defer": {
      return deferThread(ctx, thread, body);
    }
    case "split": {
      return splitThread(ctx, thread);
    }
    case "skip": {
      // the pieces keep their own cards
      await ctx.db.patch(thread._id, { status: "skipped", updatedAt: Date.now() });
      await emitThread(ctx, "piece_rejected", thread.id, { status: "skipped" }, cfg);
      return { ok: true as const };
    }
    case "edit": {
      return editThread(ctx, thread, body, cfg);
    }
    case "post": {
      return postThread(ctx, thread, body, cfg, when);
    }
    default: {
      return fail("unknown action");
    }
  }
};

export const threadAction = async (
  ctx: MutationCtx,
  body: Body,
  cfg: Cfg,
  when: When | undefined,
) => {
  if (body.action === "make") {
    return makeThread(ctx, body);
  }
  const thread = await threadDoc(ctx, String(body.id ?? ""));
  if (!thread) {
    return fail("unknown thread", 404);
  }
  if (body.action === "undoskip") {
    if (thread.status !== "skipped") {
      return fail("thread is not skipped", 409);
    }
    await ctx.db.patch(thread._id, { status: "draft", updatedAt: Date.now() });
    return { ok: true as const };
  }
  if (body.action === "undopost") {
    if (!thread.requestId) {
      return fail("nothing to undo", 409);
    }
    return cancelRequest(ctx, thread.requestId);
  }
  if (thread.status !== "draft") {
    return fail(`thread is already ${thread.status}`, 409);
  }
  return draftAction(ctx, thread, body, cfg, when);
};

/** Agent: create or replace a drafted thread. Parts name pieces by number. Pieces not yet synced are returned as `skipped`. */
/** A part the agent named by piece number that isn't synced yet. */
interface SkippedPart {
  num: Json;
  why: string;
}

const pieceByNum = (ctx: Ctx, value: Json) => {
  const num = Number(value);
  return Number.isFinite(num)
    ? ctx.db
        .query("items")
        .withIndex("byNum", (q) => q.eq("num", num))
        .first()
    : null;
};

/** The agent's parts by piece number, as parts by item id, and the numbers not in the feed yet. */
const partsByNum = async (ctx: Ctx, want: Json[]) => {
  const found = await Promise.all(
    want.map((part) => {
      const num = field(part, "num");
      return num === null || num === undefined ? null : pieceByNum(ctx, num);
    }),
  );
  const skipped: SkippedPart[] = [];
  const raw: Json[] = [];
  for (const [index, part] of want.entries()) {
    const num = field(part, "num");
    const text = field(part, "text");
    const item = found[index];
    if (num === null || num === undefined) {
      raw.push({ itemId: null, text });
    } else if (item) {
      raw.push({ itemId: item.id, text });
    } else {
      skipped.push({ num, why: "not in the feed yet" });
    }
  }
  return { raw, skipped };
};

export const agentThread = async (ctx: MutationCtx, body: Body, cfg: Cfg) => {
  const id = String(body.id ?? "").trim();
  if (!/^[\w.-]{1,80}$/u.test(id)) {
    return fail("bad thread id");
  }
  const { raw, skipped } = await partsByNum(ctx, isList(body.parts) ? body.parts : []);
  let thread = await threadDoc(ctx, id);
  if (thread && thread.status !== "draft") {
    return fail(`thread is already ${thread.status}`, 409);
  }
  // no empty ghost card when nothing is published yet
  if (!thread && !raw.length) {
    return fail("a thread needs at least one post");
  }
  const cleaned = await cleanParts(ctx, raw, cfg.captionMax);
  if ("error" in cleaned) {
    return fail(cleaned.error);
  }
  if (!thread) {
    const now = Date.now();
    await ctx.db.insert("threads", {
      batch:
        body.batch === null || body.batch === undefined ? null : String(body.batch).slice(0, 200),
      createdAt: now,
      id,
      parts: [],
      status: "draft",
      title: cleanTitle(body.title) ?? "Thread",
      updatedAt: now,
      version: 1,
    });
    thread = await threadDoc(ctx, id);
  }
  if (thread) {
    await writeParts(ctx, thread, cleaned.parts, cleanTitle(body.title));
  }
  return { id, ok: true as const, skipped, thread: await reload(ctx, id) };
};

/** Agent: split a drafted thread back into separate cards. Each piece keeps the text it had in the thread. */
export const agentThreadSplit = async (ctx: MutationCtx, id: string) => {
  const thread = await threadDoc(ctx, id);
  if (!thread) {
    return fail("unknown thread", 404);
  }
  if (thread.status !== "draft") {
    return fail(`thread is already ${thread.status}`, 409);
  }
  await Promise.all(
    thread.parts.map(async (part) => {
      const text = part.text.trim();
      const item = part.itemId && text ? await itemDoc(ctx, part.itemId) : null;
      if (item) {
        await ctx.db.patch(item._id, { caption: text });
      }
    }),
  );
  return splitThread(ctx, thread);
};

export const agentThreadGet = async (ctx: Ctx, id: string) => {
  const thread = await reload(ctx, id);
  return thread ? { thread } : fail("unknown thread", 404);
};
