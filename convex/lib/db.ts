// Row access shared by every module: lookups by the app's own string ids, the decision upsert that keeps
// `items.decided` in step, kv, and the shapes the HTTP API returns.
import { isText } from "../../src/lib/json";
import type { Json } from "../../src/lib/json";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

export type Ctx = QueryCtx | MutationCtx;
export type Item = Doc<"items">;
export type Decision = Doc<"decisions">;
export type Req = Doc<"requests">;
export type Thread = Doc<"threads">;
export type Rejection = Doc<"rejectionReasons">;

/** A failed call: the Next.js route turns it into `{error}` with this HTTP status. */
export interface Fail {
  error: string;
  status: number;
}
export const fail = (error: string, status = 400): Fail => ({ error, status });
export const isFail = <T>(value: T): value is T & Fail => {
  // new Object() boxes primitives and turns null into an empty object, so only a real Fail has both fields.
  const box = new Object(value);
  return "error" in box && "status" in box;
};

export const iso = (ms: number | null | undefined) =>
  ms === null || ms === undefined ? null : new Date(ms).toISOString();

export const itemDoc = (ctx: Ctx, id: string) =>
  ctx.db
    .query("items")
    .withIndex("byId", (q) => q.eq("id", id))
    .unique();

export const decisionDoc = (ctx: Ctx, itemId: string) =>
  ctx.db
    .query("decisions")
    .withIndex("byItem", (q) => q.eq("itemId", itemId))
    .unique();

export const decisionsForRequest = (ctx: Ctx, requestId: string) =>
  ctx.db
    .query("decisions")
    .withIndex("byRequest", (q) => q.eq("requestId", requestId))
    .collect();

export const requestDoc = (ctx: Ctx, id: string) =>
  ctx.db
    .query("requests")
    .withIndex("byId", (q) => q.eq("id", id))
    .unique();

export const threadDoc = (ctx: Ctx, id: string) =>
  ctx.db
    .query("threads")
    .withIndex("byId", (q) => q.eq("id", id))
    .unique();

export const threadForRequest = (ctx: Ctx, requestId: string) =>
  ctx.db
    .query("threads")
    .withIndex("byRequest", (q) => q.eq("requestId", requestId))
    .first();

export const rejectionForItem = (ctx: Ctx, itemId: string) =>
  ctx.db
    .query("rejectionReasons")
    .withIndex("byItem", (q) => q.eq("itemId", itemId))
    .unique();

export const kvDoc = (ctx: Ctx, key: string) =>
  ctx.db
    .query("kv")
    .withIndex("byK", (q) => q.eq("k", key))
    .unique();

export const kvGet = async <T = Json>(
  ctx: Ctx,
  key: string,
): Promise<{ at: number | null; v: T } | null> => {
  const row = await kvDoc(ctx, key);
  if (!row) {
    return null;
  }
  // SAFETY: kv values are written only by this app under fixed keys, each with one shape.
  return { at: row.at ?? null, v: row.v as T };
};

export const kvSet = async (ctx: MutationCtx, key: string, value: Json) => {
  const row = await kvDoc(ctx, key);
  const at = Date.now();
  await (row
    ? ctx.db.patch(row._id, { at, v: value })
    : ctx.db.insert("kv", { at, k: key, v: value }));
};

type DecisionFields = Partial<Omit<Decision, "_creationTime" | "_id" | "itemId" | "status">> & {
  status: string;
};

/** Upsert the item's decision (fields not given are cleared, like the old INSERT .. ON CONFLICT) and mark it decided. */
export const setDecision = async (ctx: MutationCtx, item: Item, fields: DecisionFields) => {
  const row = {
    caption: null,
    error: null,
    note: null,
    requestId: null,
    scheduleAt: null,
    tweetUrl: null,
    updatedAt: Date.now(),
    version: item.version,
    xTweetId: null,
    ...fields,
    itemId: item.id,
  };
  const existing = await decisionDoc(ctx, item.id);
  await (existing ? ctx.db.replace(existing._id, row) : ctx.db.insert("decisions", row));
  if (!item.decided) {
    await ctx.db.patch(item._id, { decided: true });
  }
};

/** Delete an item's decision and put it back among the undecided drafts. */
export const deleteDecision = async (ctx: MutationCtx, decision: Decision) => {
  await ctx.db.delete(decision._id);
  const item = await itemDoc(ctx, decision.itemId);
  if (item?.decided) {
    await ctx.db.patch(item._id, { decided: false });
  }
};

export const patchDecisionsForRequest = async (
  ctx: MutationCtx,
  requestId: string,
  patch: Partial<Decision>,
  unless: string[] = [],
) => {
  const rows = await decisionsForRequest(ctx, requestId);
  await Promise.all(
    rows
      .filter((row) => !unless.includes(row.status))
      .map((row) => ctx.db.patch(row._id, { ...patch, updatedAt: Date.now() })),
  );
};

export const patchThreadsForRequest = async (
  ctx: MutationCtx,
  requestId: string,
  patch: Partial<Thread>,
) => {
  const rows = await ctx.db
    .query("threads")
    .withIndex("byRequest", (q) => q.eq("requestId", requestId))
    .collect();
  await Promise.all(rows.map((row) => ctx.db.patch(row._id, { ...patch, updatedAt: Date.now() })));
};

/** Media is always served through the authenticated /api/media route (the Blob store can stay private). */
export const mediaPath = (key: string | null | undefined) =>
  key ? `/api/media/${key.split("/").map(encodeURIComponent).join("/")}` : null;

const thumbPath = (item: Pick<Item, "kind" | "media" | "thumb">) =>
  mediaPath(item.thumb) ?? (item.kind === "still" ? mediaPath(item.media) : null);

export const itemOut = (item: Item, threadStatus: string | null = null) => ({
  alts: item.alts,
  aspect: item.aspect ?? null,
  batch: item.batch ?? null,
  caption: item.caption,
  created: iso(item.created),
  deferred: iso(item.deferredAt),
  edited: item.edited,
  id: item.id,
  inThread: threadStatus,
  kind: item.kind,
  media: mediaPath(item.media),
  num: item.num ?? null,
  numbers: item.numbers,
  quote: item.quote ?? null,
  source: item.source,
  thumb: thumbPath(item),
  title: item.title,
  version: item.version,
});
export type ItemOut = ReturnType<typeof itemOut>;

export const itemsById = async (ctx: Ctx, ids: (string | null | undefined)[]) => {
  const unique = [...new Set(ids)].filter((id): id is string => Boolean(id));
  const rows = await Promise.all(unique.map((id) => itemDoc(ctx, id)));
  const out = new Map<string, Item>();
  for (const [index, id] of unique.entries()) {
    const row = rows[index];
    if (row) {
      out.set(id, row);
    }
  }
  return out;
};

export const threadOut = async (ctx: Ctx, thread: Thread) => {
  const byId = await itemsById(
    ctx,
    thread.parts.map((part) => part.itemId),
  );
  return {
    batch: thread.batch ?? null,
    created: iso(thread.createdAt),
    deferred: iso(thread.deferredAt),
    id: `thread:${thread.id}`,
    parts: thread.parts.map((part) => {
      const item = part.itemId ? byId.get(part.itemId) : undefined;
      const base = { itemId: part.itemId ?? null, text: part.text, url: part.url ?? null };
      if (!item) {
        return base;
      }
      return {
        ...base,
        alts: item.alts,
        aspect: item.aspect ?? null,
        itemTitle: item.title,
        kind: item.kind,
        media: mediaPath(item.media),
        num: item.num ?? null,
        numbers: item.numbers,
        source: item.source,
        thumb: thumbPath(item),
      };
    }),
    status: thread.status,
    thread: true as const,
    threadId: thread.id,
    title: thread.title ?? "Thread",
    updated: iso(thread.updatedAt),
    url: thread.url ?? null,
    version: thread.version,
  };
};

export const rejectionOut = (row: Rejection) => ({
  createdAt: iso(row.createdAt),
  id: row.id,
  itemId: row.itemId,
  reason: row.reason,
  settledAt: iso(row.settledAt),
  settlementNote: row.settlementNote ?? null,
  status: row.status,
  updatedAt: iso(row.updatedAt),
});

/** Reference images attached to an edit or batch: Blob pathnames under refs/ created by /api/upload. */
export const refKeys = (value: Json | undefined) =>
  (Array.isArray(value) ? value : [])
    .filter(isText)
    .filter((key) => /^refs\/[\w.\-/]+$/u.test(key) && !key.includes(".."))
    .slice(0, 8);

export const newId = () => crypto.randomUUID();

export const FAR_MS = 60 * 24 * 3600e3;
