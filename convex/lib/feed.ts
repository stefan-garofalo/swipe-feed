// The feed: undecided drafts and drafted threads, Later, Skipped/Restore, the owner's decisions and the agent's upserts.
import type { MutationCtx } from "../_generated/server";
import { isRecord, isText, record, text, texts } from "../../src/lib/json";
import type { Json, JsonRecord } from "../../src/lib/json";
import { quoteUrl, xLength } from "../../src/lib/x/text";
import type { Cfg, When } from "./config";
import {
  decisionDoc,
  deleteDecision,
  fail,
  iso,
  itemDoc,
  itemOut,
  kvGet,
  rejectionForItem,
  rejectionOut,
  refKeys,
  requestDoc,
  setDecision,
  threadDoc,
  threadOut,
} from "./db";
import type { Ctx, Decision, Item, Req } from "./db";
import { emit, pieceOf, threadPiece } from "./events";
import { clearRejection, cleanReason, upsertReason } from "./rejections";
import { cancelRequest, emitUndone, landRevision, newRequest, OPEN_AGENT } from "./requests";

type Quote = NonNullable<Item["quote"]>;

/** What the swipe card shows while a draft is out for regeneration. */
const regenOf = (request: Req | null, decision: Decision | null) => {
  if (!request) {
    return null;
  }
  const images = Array.isArray(request.payload?.images) ? request.payload.images.length : 0;
  return {
    at: iso(request.createdAt),
    claimedAt: iso(request.claimedAt),
    images,
    note: String(decision?.note ?? request.payload?.text ?? ""),
    requestId: request.id,
    result: request.result ?? null,
    status: request.status,
    updated: iso(request.updatedAt),
  };
};
export type Regen = NonNullable<ReturnType<typeof regenOf>>;

const openEditFor = async (ctx: Ctx, filter: (request: Req) => boolean) => {
  const batches = await Promise.all(
    OPEN_AGENT.map((status) =>
      ctx.db
        .query("requests")
        .withIndex("byStatus", (q) => q.eq("status", status))
        .collect(),
    ),
  );
  return batches
    .flat()
    .filter((row) => row.kind === "edit" && filter(row))
    .toSorted((left, right) => right.createdAt - left.createdAt);
};

const byFeedOrder = (left: Item, right: Item) => {
  const deferred = Number(Boolean(left.deferredAt)) - Number(Boolean(right.deferredAt));
  if (deferred) {
    return deferred;
  }
  if (left.deferredAt && right.deferredAt && left.deferredAt !== right.deferredAt) {
    return left.deferredAt - right.deferredAt;
  }
  const restored = (right.restoredAt ?? -1) - (left.restoredAt ?? -1);
  if (restored) {
    return restored;
  }
  return right.created - left.created || (right.num ?? 0) - (left.num ?? 0);
};

/**
 * Undecided first (restored and regenerated ones on top, then newest), then the ones sent to Later, oldest deferral
 * first. Draft threads lead. Cards out for regeneration come last, tagged with the request's live status.
 */
/** The status of each thread the given items belong to ("" when the thread row is gone). */
const threadStatuses = async (ctx: Ctx, items: Item[]) => {
  const threadIds = [
    ...new Set(items.map((item) => item.threadId).filter((id): id is string => Boolean(id))),
  ];
  const threads = await Promise.all(threadIds.map((id) => threadDoc(ctx, id)));
  return new Map(threadIds.map((id, index) => [id, threads[index]?.status ?? ""]));
};

/** Cards out for regeneration, oldest request first, each with its request's live status. */
const regenCards = async (ctx: Ctx) => {
  const rows = await ctx.db
    .query("decisions")
    .withIndex("byStatus", (q) => q.eq("status", "edit"))
    .collect();
  const editDecisions = rows.toSorted((left, right) => left.updatedAt - right.updatedAt);
  const cards = await Promise.all(
    editDecisions.map(async (decision) => {
      const [item, request] = await Promise.all([
        itemDoc(ctx, decision.itemId),
        decision.requestId ? requestDoc(ctx, decision.requestId) : null,
      ]);
      return item ? { ...itemOut(item), regen: regenOf(request, decision) } : null;
    }),
  );
  return cards.filter((card) => card !== null);
};

/** Draft threads, the ones sent to Later last, each tagged with its open edit request. */
const draftThreadCards = async (ctx: Ctx) => {
  const threadEdits = await openEditFor(ctx, (row) => Boolean(row.payload?.thread));
  const rows = await ctx.db
    .query("threads")
    .withIndex("byStatus", (q) => q.eq("status", "draft"))
    .collect();
  const drafts = rows.toSorted(
    (left, right) =>
      Number(Boolean(left.deferredAt)) - Number(Boolean(right.deferredAt)) ||
      (left.deferredAt ?? 0) - (right.deferredAt ?? 0) ||
      right.createdAt - left.createdAt,
  );
  return Promise.all(
    drafts.map(async (thread) => {
      const edit = threadEdits.find((row) => row.payload?.thread === thread.id) ?? null;
      const card = await threadOut(ctx, thread);
      return { ...card, regen: regenOf(edit, null) };
    }),
  );
};

export const feedCards = async (ctx: Ctx) => {
  const rows = await ctx.db
    .query("items")
    .withIndex("byDecided", (q) => q.eq("decided", false))
    .collect();
  const undecided = rows.toSorted(byFeedOrder);
  const threadStatus = await threadStatuses(ctx, undecided);
  const noRegen: Regen | null = null;
  const items = undecided.map((item) => ({
    ...itemOut(item, (item.threadId && threadStatus.get(item.threadId)) || null),
    regen: noRegen,
  }));
  const threads = await draftThreadCards(ctx);
  const regen = await regenCards(ctx);
  return [
    ...threads.filter((card) => !card.deferred),
    ...items.filter((card) => !card.deferred),
    ...threads.filter((card) => card.deferred),
    ...items.filter((card) => card.deferred),
    ...regen,
  ];
};
export type FeedCard = Awaited<ReturnType<typeof feedCards>>[number];

const OPEN_STATUSES = ["queued", "claimed", "sent", "working", "posting", "failed"];

/** Status line data: open and failed requests, the agent's and the publisher's last check-in, and what is waiting. */
export const statusInfo = async (ctx: Ctx) => {
  let open = 0;
  let failed = 0;
  let waiting: number | null = null;
  let due: number | null = null;
  let lastUpdate = 0;
  const byStatus = await Promise.all(
    OPEN_STATUSES.map((status) =>
      ctx.db
        .query("requests")
        .withIndex("byStatus", (q) => q.eq("status", status))
        .collect(),
    ),
  );
  for (const [index, status] of OPEN_STATUSES.entries()) {
    const rows = byStatus[index] ?? [];
    open += rows.length;
    failed += status === "failed" ? rows.length : 0;
    for (const row of rows) {
      lastUpdate = Math.max(lastUpdate, row.updatedAt);
      if (status === "queued" && (row.kind === "edit" || row.kind === "batch")) {
        waiting = Math.min(waiting ?? row.createdAt, row.createdAt);
      }
      if (status === "queued" && (row.kind === "post" || row.kind === "thread") && row.runAt) {
        due = Math.min(due ?? row.runAt, row.runAt);
      }
    }
  }
  const [agent, publisher, latest] = await Promise.all([
    kvGet(ctx, "agent"),
    kvGet(ctx, "publisher"),
    ctx.db.query("requests").withIndex("byCreated").order("desc").first(),
  ]);
  return {
    agent: agent ? { at: iso(agent.at), info: agent.v } : null,
    dueSince: iso(due),
    failed,
    open,
    publisher: publisher ? { at: iso(publisher.at), info: publisher.v } : null,
    reqs: [open, lastUpdate, latest?.id ?? "", latest?.updatedAt ?? 0].join("|"),
    waitingSince: iso(waiting),
  };
};

/** A short fingerprint of the feed text; any change to it almost surely changes the result. */
const hashString = (value: string) => {
  let hash = 0;
  for (const char of value) {
    hash = Math.imul(hash + (char.codePointAt(0) ?? 0), 2_654_435_761) % 2_147_483_647;
  }
  return hash.toString(36);
};

/** Cheap change check for clients without the live connection: they refetch /api/feed when `feed` changes. */
export const pulse = async (ctx: Ctx) => {
  const cards = await feedCards(ctx);
  const feed = cards
    .map((card) => `${card.id}:${card.version}:${card.deferred ?? ""}:${card.regen?.status ?? ""}`)
    .join(",");
  const status = await statusInfo(ctx);
  return { ...status, feed: `${cards.length}|${feed.length}|${hashString(feed)}` };
};

const parsePrev = (value: Json | undefined) => {
  if (!value) {
    return null;
  }
  const at = new Date(String(value)).getTime();
  return Number.isNaN(at) ? null : at;
};

/** Later: move an undecided card to the back of the queue. No decision, nothing for the publisher. */
export const defer = async (ctx: MutationCtx, body: JsonRecord) => {
  const item = await itemDoc(ctx, String(body.id ?? ""));
  if (!item) {
    return fail("unknown item", 404);
  }
  if (await decisionDoc(ctx, item.id)) {
    return fail("already decided", 409);
  }
  const at = body.undo ? parsePrev(body.prev) : Date.now();
  await ctx.db.patch(item._id, { deferredAt: at });
  return { deferred: iso(at), ok: true as const };
};

/** Skipped: items whose decision is a plain skip ('pass', never a post or edit), newest skip first. */
export const skipped = async (ctx: Ctx, offset: number) => {
  const limit = 50;
  const rows = await ctx.db
    .query("decisions")
    .withIndex("byStatus", (q) => q.eq("status", "pass"))
    .order("desc")
    .collect();
  const passes = rows.filter((row) => !row.requestId);
  const cards = await Promise.all(
    passes.slice(offset, offset + limit).map(async (decision) => {
      const item = await itemDoc(ctx, decision.itemId);
      if (!item) {
        return null;
      }
      const rejection = await rejectionForItem(ctx, item.id);
      return {
        ...itemOut(item),
        imported: decision.note === "imported",
        rejection: rejection ? rejectionOut(rejection) : null,
        skippedAt: iso(decision.updatedAt),
      };
    }),
  );
  const page = cards.filter((card) => card !== null);
  return { items: page, limit, offset, total: passes.length };
};

/** Restore a skipped item: only a 'pass' decision with no request is deleted, so posted/queued/edit items can't be touched. */
export const restore = async (ctx: MutationCtx, id: string) => {
  const decision = await decisionDoc(ctx, id);
  if (decision?.status !== "pass" || decision.requestId) {
    return fail("not a skipped item (posted or in progress?)", 409);
  }
  await deleteDecision(ctx, decision);
  await clearRejection(ctx, id);
  const item = await itemDoc(ctx, id);
  if (!item) {
    return { item: null, ok: true as const };
  }
  // restoredAt keeps the agent's sync from re-importing an old skip mark for it
  await ctx.db.patch(item._id, { deferredAt: null, restoredAt: Date.now() });
  const next = await itemDoc(ctx, id);
  return { item: next ? itemOut(next) : null, ok: true as const };
};

/** An owner decision on a card out for regeneration replaces that regeneration: close the open edit requests. */
const supersedeEdits = async (ctx: MutationCtx, itemId: string, why: string) => {
  const rows = await ctx.db
    .query("requests")
    .withIndex("byItem", (q) => q.eq("itemId", itemId))
    .collect();
  const open = rows.filter((row) => row.kind === "edit" && OPEN_AGENT.includes(row.status));
  await Promise.all(
    open.map((row) =>
      ctx.db.patch(row._id, { result: why, status: "canceled", updatedAt: Date.now() }),
    ),
  );
};

type DecideBody = JsonRecord;

const decidePass = async (ctx: MutationCtx, item: Item, body: DecideBody, cfg: Cfg) => {
  await supersedeEdits(ctx, item.id, "skipped instead");
  await setDecision(ctx, item, { status: "pass" });
  const reason = cleanReason(body.reason);
  const rejection = reason ? await upsertReason(ctx, item.id, reason) : null;
  await emit(
    ctx,
    "piece_rejected",
    pieceOf(item),
    { reason: rejection?.reason ?? null, status: "open" },
    cfg.appUrl,
  );
  return rejection ? { ok: true as const, rejection } : { ok: true as const };
};

const decideUndo = async (ctx: MutationCtx, item: Item, cfg: Cfg) => {
  const decision = await decisionDoc(ctx, item.id);
  if (!decision) {
    return { ok: true as const };
  }
  if (decision.requestId) {
    const request = await requestDoc(ctx, decision.requestId);
    if (request?.kind === "edit") {
      await supersedeEdits(ctx, item.id, "undone by you");
    } else {
      const canceled = await cancelRequest(ctx, decision.requestId);
      if ("error" in canceled) {
        return canceled;
      }
    }
  }
  const still = await decisionDoc(ctx, item.id);
  if (still) {
    await deleteDecision(ctx, still);
  }
  await clearRejection(ctx, item.id);
  await ctx.db.patch(item._id, { deferredAt: null });
  await emitUndone(ctx, item.id, decision.requestId ?? "", cfg.appUrl);
  return { ok: true as const };
};

const decideEdit = async (ctx: MutationCtx, item: Item, body: DecideBody, cfg: Cfg) => {
  const images = refKeys(body.images);
  const note =
    String(body.note ?? "")
      .trim()
      .slice(0, 4000) || (images.length ? "(see the reference images)" : "");
  if (!note) {
    return fail("describe the edit");
  }
  await supersedeEdits(ctx, item.id, "replaced by a newer edit request");
  const payload: JsonRecord = {
    piece: item.num ?? null,
    text: note,
    title: item.title,
  };
  if (images.length) {
    payload.images = images;
  }
  const requestId = await newRequest(ctx, { itemId: item.id, kind: "edit", payload });
  await setDecision(ctx, item, { note, requestId, status: "edit" });
  await emit(
    ctx,
    "regeneration_requested",
    pieceOf(item),
    { note, requestId, status: "queued" },
    cfg.appUrl,
  );
  return { ok: true as const, relay: true, requestId };
};

const IDEMPOTENCY_KEY = /^[\w-]{8,80}$/u;

const duplicateReply = (request: Req) => ({
  duplicate: true,
  ok: true as const,
  requestId: request.id,
  runAt: iso(request.runAt),
  when: request.scheduleMode ?? null,
});

/**
 * The request an approval repeats, if any: the phone retries a POST after a network drop (same idempotency key), or
 * the same caption is approved again while its post is still on its way.
 */
const repeatedPost = async (ctx: MutationCtx, item: Item, caption: string, key: string | null) => {
  if (key) {
    const dup = await ctx.db
      .query("requests")
      .withIndex("byIdempotency", (q) => q.eq("idempotencyKey", key))
      .first();
    if (dup) {
      return dup;
    }
  }
  const previous = await decisionDoc(ctx, item.id);
  const previousRequest = previous?.requestId ? await requestDoc(ctx, previous.requestId) : null;
  const same =
    previous &&
    previousRequest &&
    previous.caption === caption &&
    ["queued", "claimed", "posting", "posted"].includes(previousRequest.status);
  return same ? previousRequest : null;
};

const decidePost = async (
  ctx: MutationCtx,
  item: Item,
  body: DecideBody,
  cfg: Cfg,
  when: When | undefined,
) => {
  const caption = String(body.caption ?? "").trim();
  if (!caption) {
    return fail("caption is empty");
  }
  if (xLength(caption) > cfg.captionMax) {
    return fail(`caption is over ${cfg.captionMax} characters`);
  }
  const key = isText(body.key) && IDEMPOTENCY_KEY.test(body.key) ? body.key : null;
  // If the first try landed, hand back that request instead of queueing a second post.
  const repeated = await repeatedPost(ctx, item, caption, key);
  if (repeated) {
    return duplicateReply(repeated);
  }
  // quote post: the app sends quoteUrl (editable or clearable in the post sheet); anything that isn't an X post link is refused
  const rawQuote = String(body.quoteUrl ?? "").trim();
  const quote = rawQuote ? quoteUrl(rawQuote) : null;
  if (rawQuote && !quote) {
    return fail("the quote link must be an X post link");
  }
  if (!when) {
    return fail("bad schedule time");
  }
  if ("error" in when) {
    return fail(when.error);
  }
  await supersedeEdits(ctx, item.id, "approved instead");
  const payload: JsonRecord = {
    caption,
    media: item.media ?? null,
    num: item.num ?? null,
    title: item.title,
  };
  if (quote) {
    payload.quoteUrl = quote;
  }
  const requestId = await newRequest(ctx, {
    idempotencyKey: key,
    itemId: item.id,
    kind: "post",
    payload,
    runAt: when.runAt,
    scheduleMode: when.mode,
  });
  const status = when.mode === "now" ? "queued" : "scheduled";
  await setDecision(ctx, item, {
    caption,
    requestId,
    scheduleAt: when.mode === "now" ? null : when.runAt,
    status,
  });
  await emit(
    ctx,
    "piece_approved",
    pieceOf(item),
    { requestId, runAt: iso(when.runAt), status },
    cfg.appUrl,
  );
  return { ok: true as const, requestId, runAt: iso(when.runAt), when: when.mode };
};

export const decide = async (
  ctx: MutationCtx,
  body: DecideBody,
  cfg: Cfg,
  when: When | undefined,
) => {
  const item = await itemDoc(ctx, String(body.id ?? ""));
  if (!item) {
    return fail("unknown item", 404);
  }
  switch (body.action) {
    case "pass": {
      return decidePass(ctx, item, body, cfg);
    }
    case "undo": {
      return decideUndo(ctx, item, cfg);
    }
    case "edit": {
      return decideEdit(ctx, item, body, cfg);
    }
    case "post": {
      return decidePost(ctx, item, body, cfg, when);
    }
    default: {
      return fail("unknown action");
    }
  }
};

/** Owner: thread-level events reuse the same outbox. */
export const emitThread = async (
  ctx: MutationCtx,
  event: "piece_approved" | "piece_rejected" | "regeneration_requested",
  threadId: string,
  fields: { note?: string; requestId?: string; runAt?: string | null; status?: string },
  cfg: Cfg,
) => {
  const thread = await threadDoc(ctx, threadId);
  if (thread) {
    await emit(ctx, event, threadPiece(thread), fields, cfg.appUrl);
  }
};

// ---- agent: upsert drafts ----
const ID = /^[\w.-]{1,120}$/u;
const KEY = /^[\w./-]{1,300}$/u;

/** One draft as the agent sends it (any JSON object; cleanItem decides what is usable). */
export type IncomingItem = JsonRecord;

type CleanRow = Omit<Item, "_creationTime" | "_id" | "decided" | "edited" | "id" | "quote">;

/** The first of media/thumb that is set but not a safe stored-object key, if any. */
const badKeyField = (raw: IncomingItem) =>
  (["media", "thumb"] as const).find((name) => {
    const value = raw[name];
    return (
      value !== null &&
      value !== undefined &&
      (!KEY.test(String(value)) || String(value).includes(".."))
    );
  });

const kindOf = (raw: IncomingItem) => {
  if (raw.kind === "video" || raw.kind === "text") {
    return raw.kind;
  }
  return raw.media ? "still" : "text";
};

const optionalNumber = (value: Json | undefined) =>
  value === null || value === undefined ? Number.NaN : Number(value);

const cleanRow = (raw: IncomingItem): CleanRow => {
  const created = raw.created ? new Date(String(raw.created)).getTime() : Number.NaN;
  const num = optionalNumber(raw.num);
  const aspect = Number(raw.aspect);
  return {
    alts: texts(raw.alts)
      .filter((alt) => Boolean(alt.trim()))
      .map((alt) => alt.slice(0, 25_000))
      .slice(0, 12),
    aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : null,
    batch: raw.batch === null || raw.batch === undefined ? null : text(raw.batch, 200),
    caption: text(raw.caption, 25_000),
    created: Number.isNaN(created) ? Date.now() : created,
    kind: kindOf(raw),
    media: raw.media ? String(raw.media) : null,
    num: Number.isFinite(num) ? Math.trunc(num) : null,
    numbers: text(raw.numbers, 8000),
    source: text(raw.source, 2000),
    thumb: raw.thumb ? String(raw.thumb) : null,
    title: text(raw.title, 300),
    version: Math.trunc(Number(raw.version) || 0),
  };
};

const cleanItem = (entry: Json): { error: string } | { raw: IncomingItem; row: CleanRow } => {
  // Anything but an object has no id, so it is refused below like an object without one.
  const raw = record(entry);
  if (!ID.test(String(raw.id ?? ""))) {
    return { error: `bad id ${JSON.stringify(raw.id)}` };
  }
  const badField = badKeyField(raw);
  if (badField) {
    return { error: `${String(raw.id)}: bad ${badField} key` };
  }
  return { raw, row: cleanRow(raw) };
};

const cleanQuote = (raw: Json | undefined): Quote | null => {
  if (!isRecord(raw)) {
    return null;
  }
  const quote = raw;
  const url = quoteUrl(quote.url);
  return url
    ? {
        handle: text(quote.handle, 60),
        name: text(quote.name, 120),
        text: text(quote.text, 1200),
        url,
      }
    : null;
};

const CONTENT_FIELDS = [
  "alts",
  "aspect",
  "caption",
  "kind",
  "media",
  "numbers",
  "source",
  "thumb",
  "title",
] as const;
const sameContent = (have: Item, row: CleanRow) =>
  CONTENT_FIELDS.every(
    (field) => JSON.stringify(have[field] ?? null) === JSON.stringify(row[field] ?? null),
  );

/**
 * Has the regeneration landed? A new version or changed content always counts. The same bytes count too once the
 * agent picked the request up (claimed, working, sent to the pipeline webhook, or done), so an unchanged `publish --all`
 * right after you asked for an edit doesn't close your request before the agent has seen it.
 */
const revisionLanded = async (ctx: MutationCtx, have: Item, row: CleanRow) => {
  if (have.version !== row.version || !sameContent(have, row)) {
    return true;
  }
  const decision = await decisionDoc(ctx, have.id);
  const request = decision?.requestId ? await requestDoc(ctx, decision.requestId) : null;
  return Boolean(request && request.kind === "edit" && request.status !== "queued");
};

interface UpsertCounts {
  added: number;
  landed: number;
  updated: number;
}

/** Is a regeneration of this item still open (an edit decision, or an open edit request)? */
const awaitsRevision = async (ctx: MutationCtx, id: string, decision: Decision | null) => {
  if (decision?.status === "edit") {
    return true;
  }
  const requests = await ctx.db
    .query("requests")
    .withIndex("byItem", (q) => q.eq("itemId", id))
    .collect();
  return requests.some((request) => request.kind === "edit" && OPEN_AGENT.includes(request.status));
};

/** What the agent's sync says already happened to a piece outside the app (skipped or posted), if anything. */
interface Handled {
  status: "pass" | "posted";
  tweetUrl: string | null;
}

const updateExisting = async (
  ctx: MutationCtx,
  have: Item,
  row: CleanRow,
  handled: Handled | null,
  counts: UpsertCounts,
) => {
  const decision = await decisionDoc(ctx, have.id);
  const awaitingRevision = await awaitsRevision(ctx, have.id, decision);
  const changed = have.version !== row.version;
  const landed = awaitingRevision && (await revisionLanded(ctx, have, row));
  if (changed || landed) {
    counts.updated += changed ? 1 : 0;
    await ctx.db.patch(have._id, { ...row, updatedAt: Date.now() });
  }
  if (landed) {
    counts.landed += 1;
    await landRevision(ctx, have.id, "new version synced");
  } else if (!changed && handled && !decision && !(handled.status === "pass" && have.restoredAt)) {
    await setDecision(ctx, have, { note: "imported", ...handled });
  }
};

const insertNew = async (
  ctx: MutationCtx,
  id: string,
  row: CleanRow,
  handled: Handled | null,
  counts: UpsertCounts,
) => {
  counts.added += 1;
  await ctx.db.insert("items", {
    ...row,
    decided: false,
    edited: false,
    id,
    updatedAt: Date.now(),
  });
  const have = await itemDoc(ctx, id);
  if (handled && have) {
    await setDecision(ctx, have, { note: "imported", ...handled });
  }
};

const upsertOne = async (
  ctx: MutationCtx,
  raw: IncomingItem,
  row: CleanRow,
  counts: UpsertCounts,
) => {
  const id = String(raw.id);
  const handled: Handled | null =
    raw.handled === "pass" || raw.handled === "posted"
      ? { status: raw.handled, tweetUrl: isText(raw.tweetUrl) ? raw.tweetUrl : null }
      : null;
  const have = await itemDoc(ctx, id);
  await (have
    ? updateExisting(ctx, have, row, handled, counts)
    : insertNew(ctx, id, row, handled, counts));
  // quote: sent only for pieces whose meta has one ({url, handle, name, text}, or null to clear); written whatever the version
  const current = await itemDoc(ctx, id);
  if (raw.quote !== undefined && current) {
    await ctx.db.patch(current._id, { quote: cleanQuote(raw.quote) });
  }
};

interface Cleaned {
  raw: IncomingItem;
  row: CleanRow;
}

/** Upsert the drafts one after another, in list order (a later entry for the same id sees the earlier one). */
const upsertInOrder = async (ctx: MutationCtx, cleaned: Cleaned[], counts: UpsertCounts) => {
  const [first, ...rest] = cleaned;
  if (!first) {
    return;
  }
  await upsertOne(ctx, first.raw, first.row, counts);
  await upsertInOrder(ctx, rest, counts);
};

/** Stored-object keys the drafts point at that were never committed. */
const missingMedia = async (ctx: MutationCtx, cleaned: Cleaned[]) => {
  const keys = [
    ...new Set(
      cleaned
        .flatMap(({ row }) => [row.media, row.thumb])
        .filter((key): key is string => Boolean(key)),
    ),
  ];
  const stored = await Promise.all(
    keys.map((key) =>
      ctx.db
        .query("media")
        .withIndex("byKey", (q) => q.eq("key", key))
        .unique(),
    ),
  );
  return keys.filter((_key, index) => !stored[index]);
};

export const upsertItems = async (ctx: MutationCtx, list: Json | undefined) => {
  if (!Array.isArray(list)) {
    return fail("items must be a list");
  }
  if (list.length > 200) {
    return fail("200 items per call at most");
  }
  const cleaned: Cleaned[] = [];
  for (const entry of list) {
    const result = cleanItem(entry);
    if ("error" in result) {
      return fail(result.error);
    }
    cleaned.push(result);
  }
  const missing = await missingMedia(ctx, cleaned);
  if (missing.length) {
    return fail(`media not uploaded yet: ${missing.slice(0, 5).join(", ")}`);
  }
  const counts: UpsertCounts = { added: 0, landed: 0, updated: 0 };
  await upsertInOrder(ctx, cleaned, counts);
  return { ok: true as const, ...counts };
};

export const heartbeat = async (ctx: MutationCtx, info: Json | undefined) => {
  const row = await ctx.db
    .query("kv")
    .withIndex("byK", (q) => q.eq("k", "agent"))
    .unique();
  const value = info ?? {};
  await (row
    ? ctx.db.patch(row._id, { at: Date.now(), v: value })
    : ctx.db.insert("kv", { at: Date.now(), k: "agent", v: value }));
  return { ok: true as const };
};
