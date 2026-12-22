// Row access shared by every module: lookups by the app's own string ids, the decision upsert that keeps
// `items.decided` in step, kv, and the shapes the HTTP API returns. Every function is an Effect over the current
// function context (`read` in a query or mutation, `write` in a mutation).
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Doc } from "../_generated/dataModel";
import { read, write } from "./effect/services";
import { jsonOf, textsOf } from "./json";
import type { Json } from "./json";

export type Item = Doc<"items">;
export type Decision = Doc<"decisions">;
export type Req = Doc<"requests">;
export type Thread = Doc<"threads">;
export type Rejection = Doc<"rejectionReasons">;

export const FAR_MS = 60 * 24 * 3600e3;

/** The current time in ms (the Effect clock, so tests can move it). */
export const now = Clock.currentTimeMillis;

export const iso = (ms: number | null | undefined) =>
  ms === null || ms === undefined ? null : new Date(ms).toISOString();

export const newId = Effect.sync(() => crypto.randomUUID());

/** Present and not empty. */
export const filled = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== "";

export const itemDoc = (id: string) =>
  read((ctx) =>
    ctx.db
      .query("items")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique(),
  );

export const decisionDoc = (itemId: string) =>
  read((ctx) =>
    ctx.db
      .query("decisions")
      .withIndex("byItem", (q) => q.eq("itemId", itemId))
      .unique(),
  );

export const decisionsForRequest = (requestId: string) =>
  read((ctx) =>
    ctx.db
      .query("decisions")
      .withIndex("byRequest", (q) => q.eq("requestId", requestId))
      .collect(),
  );

export const requestDoc = (id: string) =>
  read((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique(),
  );

export const requestsByStatus = (status: string) =>
  read((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byStatus", (q) => q.eq("status", status))
      .collect(),
  );

/** Requests in any of these statuses (one index read per status). */
export const requestsIn = (statuses: readonly string[]) =>
  Effect.map(Effect.forEach(statuses, requestsByStatus, { concurrency: "unbounded" }), (batches) =>
    batches.flat(),
  );

export const requestsForItem = (itemId: string) =>
  read((ctx) =>
    ctx.db
      .query("requests")
      .withIndex("byItem", (q) => q.eq("itemId", itemId))
      .collect(),
  );

export const threadDoc = (id: string) =>
  read((ctx) =>
    ctx.db
      .query("threads")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique(),
  );

export const threadForRequest = (requestId: string) =>
  read((ctx) =>
    ctx.db
      .query("threads")
      .withIndex("byRequest", (q) => q.eq("requestId", requestId))
      .first(),
  );

export const rejectionForItem = (itemId: string) =>
  read((ctx) =>
    ctx.db
      .query("rejectionReasons")
      .withIndex("byItem", (q) => q.eq("itemId", itemId))
      .unique(),
  );

export const kvDoc = (key: string) =>
  read((ctx) =>
    ctx.db
      .query("kv")
      .withIndex("byK", (q) => q.eq("k", key))
      .unique(),
  );

/** A stored kv value as JSON, with the time it was written; null when nothing is stored under the key. */
export const kvGet = Effect.fn("Db.kvGet")(function* (key: string) {
  const row = yield* kvDoc(key);
  return row === null ? null : { at: row.at ?? null, v: jsonOf(row.v) };
});

export const kvSet = Effect.fn("Db.kvSet")(function* (key: string, value: Json) {
  const row = yield* kvDoc(key);
  const at = yield* now;
  yield* row === null
    ? write((ctx) => ctx.db.insert("kv", { at, k: key, v: value }))
    : write((ctx) => ctx.db.patch(row._id, { at, v: value }));
});

type DecisionFields = Partial<Omit<Decision, "_creationTime" | "_id" | "itemId" | "status">> & {
  status: string;
};

/** Upsert the item's decision (fields not given are cleared, like the old INSERT .. ON CONFLICT) and mark it decided. */
export const setDecision = Effect.fn("Db.setDecision")(function* (
  item: Item,
  fields: DecisionFields,
) {
  const row = {
    caption: null,
    error: null,
    note: null,
    requestId: null,
    scheduleAt: null,
    tweetUrl: null,
    updatedAt: yield* now,
    version: item.version,
    xTweetId: null,
    ...fields,
    itemId: item.id,
  };
  const existing = yield* decisionDoc(item.id);
  yield* existing === null
    ? write((ctx) => ctx.db.insert("decisions", row))
    : write((ctx) => ctx.db.replace(existing._id, row));
  if (!item.decided) {
    yield* write((ctx) => ctx.db.patch(item._id, { decided: true }));
  }
});

/** Delete an item's decision and put it back among the undecided drafts. */
export const deleteDecision = Effect.fn("Db.deleteDecision")(function* (decision: Decision) {
  yield* write((ctx) => ctx.db.delete(decision._id));
  const item = yield* itemDoc(decision.itemId);
  if (item?.decided === true) {
    yield* write((ctx) => ctx.db.patch(item._id, { decided: false }));
  }
});

export const patchDecisionsForRequest = Effect.fn("Db.patchDecisionsForRequest")(function* (
  requestId: string,
  patch: Partial<Decision>,
  unless: readonly string[] = [],
) {
  const rows = yield* decisionsForRequest(requestId);
  const updatedAt = yield* now;
  yield* Effect.forEach(
    rows.filter((row) => !unless.includes(row.status)),
    (row) => write((ctx) => ctx.db.patch(row._id, { ...patch, updatedAt })),
    { discard: true },
  );
});

export const patchThreadsForRequest = Effect.fn("Db.patchThreadsForRequest")(function* (
  requestId: string,
  patch: Partial<Thread>,
) {
  const rows = yield* read((ctx) =>
    ctx.db
      .query("threads")
      .withIndex("byRequest", (q) => q.eq("requestId", requestId))
      .collect(),
  );
  const updatedAt = yield* now;
  yield* Effect.forEach(
    rows,
    (row) => write((ctx) => ctx.db.patch(row._id, { ...patch, updatedAt })),
    { discard: true },
  );
});

/** Media is always served through the authenticated /api/media route (the Blob store can stay private). */
export const mediaPath = (key: string | null | undefined) =>
  filled(key) ? `/api/media/${key.split("/").map(encodeURIComponent).join("/")}` : null;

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
  revision: item.revision ?? null,
  source: item.source,
  thumb: thumbPath(item),
  title: item.title,
  version: item.version,
});
export type ItemOut = ReturnType<typeof itemOut>;

/** The items with these ids that exist, by id. */
export const itemsById = Effect.fn("Db.itemsById")(function* (
  ids: readonly (string | null | undefined)[],
) {
  const unique = [...new Set(ids)].filter(filled);
  const rows = yield* Effect.forEach(unique, itemDoc, { concurrency: "unbounded" });
  const out = new Map<string, Item>();
  for (const row of rows) {
    if (row !== null) {
      out.set(row.id, row);
    }
  }
  return out;
});

export const threadOut = Effect.fn("Db.threadOut")(function* (thread: Thread) {
  const byId = yield* itemsById(thread.parts.map((part) => part.itemId));
  return {
    batch: thread.batch ?? null,
    created: iso(thread.createdAt),
    deferred: iso(thread.deferredAt),
    id: `thread:${thread.id}`,
    parts: thread.parts.map((part) => {
      const item = part.itemId === null ? undefined : byId.get(part.itemId);
      const base = { itemId: part.itemId, text: part.text, url: part.url ?? null };
      if (item === undefined) {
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
});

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

const REF_KEY = /^refs\/[\w.\-/]+$/u;

/** Reference images attached to an edit or batch: Blob pathnames under refs/ created by /api/upload. */
export const refKeys = (value: Json | undefined) =>
  textsOf(value)
    .filter((key) => REF_KEY.test(key) && !key.includes(".."))
    .slice(0, 8);
