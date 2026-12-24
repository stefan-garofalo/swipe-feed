// The feed: undecided drafts and drafted threads, Later, Skipped/Restore, the owner's decisions and the agent's upserts.
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import type { Cfg } from "./config";
import {
  decisionDoc,
  deleteDecision,
  filled,
  iso,
  itemDoc,
  itemOut,
  kvGet,
  now,
  refKeys,
  rejectionForItem,
  rejectionOut,
  requestDoc,
  requestsIn,
  requestsForItem,
  setDecision,
  threadDoc,
  threadOut,
} from "./db";
import type { Decision, Item, Req } from "./db";
import type { Refused } from "./effect/errors";
import { read, write } from "./effect/services";
import type { Reader, Writer } from "./effect/services";
import { refuse } from "./errors";
import { emit, pieceOf, threadPiece } from "./events";
import {
  isJsonList,
  isJsonObject,
  Loose,
  LooseStruct,
  numberOf,
  recordOf,
  stringOrNull,
  Text,
  textOf,
  textsOf,
} from "./json";
import type { Json, JsonObject } from "./json";
import {
  baselineOf,
  decodeBaseline,
  decodeChangePlan,
  enforceChangePlan,
  planRequiredOf,
  revisionSummaryOf,
  storeAcceptedPlan,
} from "./changeplan";
import type { Proposed, RevisionSummary } from "./changeplan";
import { cleanReason, clearRejection, upsertReason } from "./rejections";
import {
  cancelRequest,
  emitUndone,
  landRevision,
  newRequest,
  OPEN_AGENT,
  payloadOf,
} from "./requests";
import { resolveWhen } from "./schedule/when";
import type { WhenMode } from "./schedule/when";
import { quoteUrl, xLength } from "./text";

type Quote = NonNullable<Item["quote"]>;

/** A time field that is set (the app has always read 0 like a missing time). */
const isSet = (ms: number | null | undefined): ms is number =>
  ms !== null && ms !== undefined && ms !== 0;

/** What the swipe card shows while a draft is out for regeneration. */
const regenOf = (request: Req | null, decision: Decision | null) => {
  if (request === null) {
    return null;
  }
  const payload = payloadOf(request);
  const images = isJsonList(payload.images) ? payload.images.length : 0;
  return {
    at: iso(request.createdAt),
    claimedAt: iso(request.claimedAt),
    images,
    note: textOf(decision?.note ?? payload.text),
    requestId: request.id,
    result: request.result ?? null,
    status: request.status,
    updated: iso(request.updatedAt),
  };
};
export type Regen = NonNullable<ReturnType<typeof regenOf>>;

/** Open edit requests, newest first. */
const openEdits = Effect.map(requestsIn(OPEN_AGENT), (rows) =>
  rows
    .filter((row) => row.kind === "edit")
    .toSorted((left, right) => right.createdAt - left.createdAt),
);

const byFeedOrder = (left: Item, right: Item) => {
  const deferred = Number(isSet(left.deferredAt)) - Number(isSet(right.deferredAt));
  if (deferred !== 0) {
    return deferred;
  }
  if (isSet(left.deferredAt) && isSet(right.deferredAt) && left.deferredAt !== right.deferredAt) {
    return left.deferredAt - right.deferredAt;
  }
  const restored = (right.restoredAt ?? -1) - (left.restoredAt ?? -1);
  if (restored !== 0) {
    return restored;
  }
  return right.created - left.created || (right.num ?? 0) - (left.num ?? 0);
};

/** The status of each thread the given items belong to ("" when the thread row is gone). */
const threadStatuses = Effect.fn("Feed.threadStatuses")(function* (items: readonly Item[]) {
  const threadIds = [...new Set(items.map((item) => item.threadId).filter(filled))];
  const threads = yield* Effect.forEach(threadIds, threadDoc, { concurrency: "unbounded" });
  return new Map(threadIds.map((id, index) => [id, threads[index]?.status ?? ""]));
});

/** Cards out for regeneration, oldest request first, each with its request's live status. */
const regenCards = Effect.gen(function* () {
  const rows = yield* read((ctx) =>
    ctx.db
      .query("decisions")
      .withIndex("byStatus", (q) => q.eq("status", "edit"))
      .collect(),
  );
  const editDecisions = rows.toSorted((left, right) => left.updatedAt - right.updatedAt);
  const cards = yield* Effect.forEach(
    editDecisions,
    (decision) =>
      Effect.map(
        Effect.all(
          [
            itemDoc(decision.itemId),
            filled(decision.requestId) ? requestDoc(decision.requestId) : Effect.succeed(null),
          ],
          { concurrency: "unbounded" },
        ),
        ([item, request]) =>
          item === null ? null : { ...itemOut(item), regen: regenOf(request, decision) },
      ),
    { concurrency: "unbounded" },
  );
  return cards.filter((card) => card !== null);
});

/** The thread an edit request is about (thread edits carry `thread` in their payload). */
const threadOfEdit = (row: Req) => payloadOf(row).thread;

/** Draft threads, the ones sent to Later last, each tagged with its open edit request. */
const draftThreadCards = Effect.gen(function* () {
  const threadEdits = (yield* openEdits).filter((row) => Predicate.isTruthy(threadOfEdit(row)));
  const rows = yield* read((ctx) =>
    ctx.db
      .query("threads")
      .withIndex("byStatus", (q) => q.eq("status", "draft"))
      .collect(),
  );
  const drafts = rows.toSorted(
    (left, right) =>
      Number(isSet(left.deferredAt)) - Number(isSet(right.deferredAt)) ||
      (left.deferredAt ?? 0) - (right.deferredAt ?? 0) ||
      right.createdAt - left.createdAt,
  );
  return yield* Effect.forEach(
    drafts,
    (thread) =>
      Effect.map(threadOut(thread), (card) => {
        const edit = threadEdits.find((row) => threadOfEdit(row) === thread.id) ?? null;
        return { ...card, regen: regenOf(edit, null) };
      }),
    { concurrency: "unbounded" },
  );
});

/**
 * Undecided first (restored and regenerated ones on top, then newest), then the ones sent to Later, oldest deferral
 * first. Draft threads lead. Cards out for regeneration come last, tagged with the request's live status.
 */
export const feedCards = Effect.gen(function* () {
  const rows = yield* read((ctx) =>
    ctx.db
      .query("items")
      .withIndex("byDecided", (q) => q.eq("decided", false))
      .collect(),
  );
  const undecided = rows.toSorted(byFeedOrder);
  const threadStatus = yield* threadStatuses(undecided);
  const noRegen: Regen | null = null;
  const items = undecided.map((item) => {
    const status = filled(item.threadId) ? threadStatus.get(item.threadId) : undefined;
    return { ...itemOut(item, filled(status) ? status : null), regen: noRegen };
  });
  const threads = yield* draftThreadCards;
  const regen = yield* regenCards;
  return [
    ...threads.filter((card) => card.deferred === null),
    ...items.filter((card) => card.deferred === null),
    ...threads.filter((card) => card.deferred !== null),
    ...items.filter((card) => card.deferred !== null),
    ...regen,
  ];
});

const OPEN_STATUSES = [
  "awaiting_owner",
  "queued",
  "claimed",
  "sent",
  "working",
  "posting",
  "failed",
];

/** Status line data: open and failed requests, the agent's and the publisher's last check-in, and what is waiting. */
export const statusInfo = Effect.gen(function* () {
  let failed = 0;
  let waiting: number | null = null;
  let due: number | null = null;
  let lastUpdate = 0;
  const rows = yield* requestsIn(OPEN_STATUSES);
  for (const row of rows) {
    failed += row.status === "failed" ? 1 : 0;
    lastUpdate = Math.max(lastUpdate, row.updatedAt);
    if (row.status === "queued" && (row.kind === "edit" || row.kind === "batch")) {
      waiting = Math.min(waiting ?? row.createdAt, row.createdAt);
    }
    if (
      row.status === "queued" &&
      (row.kind === "post" || row.kind === "thread") &&
      isSet(row.runAt)
    ) {
      due = Math.min(due ?? row.runAt, row.runAt);
    }
  }
  const open = rows.length;
  const [agent, publisher, latest] = yield* Effect.all(
    [
      kvGet("agent"),
      kvGet("publisher"),
      read((ctx) => ctx.db.query("requests").withIndex("byCreated").order("desc").first()),
    ],
    { concurrency: "unbounded" },
  );
  return {
    agent: agent === null ? null : { at: iso(agent.at), info: agent.v },
    dueSince: iso(due),
    failed,
    open,
    publisher: publisher === null ? null : { at: iso(publisher.at), info: publisher.v },
    reqs: [open, lastUpdate, latest?.id ?? "", latest?.updatedAt ?? 0].join("|"),
    waitingSince: iso(waiting),
  };
});

/** A short fingerprint of the feed text; any change to it almost surely changes the result. */
const hashString = (value: string) => {
  let hash = 0;
  for (const char of value) {
    hash = Math.imul(hash + (char.codePointAt(0) ?? 0), 2_654_435_761) % 2_147_483_647;
  }
  return hash.toString(36);
};

/** Cheap change check for clients without the live connection: they refetch /api/feed when `feed` changes. */
export const pulse = Effect.gen(function* () {
  const cards = yield* feedCards;
  const feed = cards
    .map((card) => `${card.id}:${card.version}:${card.deferred ?? ""}:${card.regen?.status ?? ""}`)
    .join(",");
  const status = yield* statusInfo;
  return { ...status, feed: `${cards.length}|${feed.length}|${hashString(feed)}` };
});

/** The time an Undo of Later puts back: the deferral the app remembered, or none. */
export const previousTime = (value: Json | undefined) => {
  if (!Predicate.isTruthy(value)) {
    return null;
  }
  const at = new Date(textOf(value)).getTime();
  return Number.isNaN(at) ? null : at;
};

/** POST /api/defer: `{ id, undo?, prev? }`. */
export const DeferBody = LooseStruct({ id: Text(), prev: Loose, undo: Loose });

/** Later: move an undecided card to the back of the queue. No decision, nothing for the publisher. */
export const defer = Effect.fn("Feed.defer")(function* (body: typeof DeferBody.Type) {
  const item = yield* itemDoc(body.id);
  if (item === null) {
    return yield* refuse("unknown item", 404);
  }
  if ((yield* decisionDoc(item.id)) !== null) {
    return yield* refuse("already decided", 409);
  }
  const at = Predicate.isTruthy(body.undo) ? previousTime(body.prev) : yield* now;
  yield* write((ctx) => ctx.db.patch(item._id, { deferredAt: at }));
  return { deferred: iso(at), ok: true as const };
});

/** Skipped: items whose decision is a plain skip ('pass', never a post or edit), newest skip first. */
export const skipped = Effect.fn("Feed.skipped")(function* (offset: number) {
  const limit = 50;
  const rows = yield* read((ctx) =>
    ctx.db
      .query("decisions")
      .withIndex("byStatus", (q) => q.eq("status", "pass"))
      .order("desc")
      .collect(),
  );
  const passes = rows.filter((row) => !filled(row.requestId));
  const cards = yield* Effect.forEach(
    passes.slice(offset, offset + limit),
    (decision) =>
      Effect.gen(function* () {
        const item = yield* itemDoc(decision.itemId);
        if (item === null) {
          return null;
        }
        const rejection = yield* rejectionForItem(item.id);
        return {
          ...itemOut(item),
          imported: decision.note === "imported",
          rejection: rejection === null ? null : rejectionOut(rejection),
          skippedAt: iso(decision.updatedAt),
        };
      }),
    { concurrency: "unbounded" },
  );
  const page = cards.filter((card) => card !== null);
  return { items: page, limit, offset, total: passes.length };
});

/** Restore a skipped item: only a 'pass' decision with no request is deleted, so posted/queued/edit items can't be touched. */
export const restore = Effect.fn("Feed.restore")(function* (id: string) {
  const decision = yield* decisionDoc(id);
  if (decision?.status !== "pass" || filled(decision.requestId)) {
    return yield* refuse("not a skipped item (posted or in progress?)", 409);
  }
  yield* deleteDecision(decision);
  yield* clearRejection(id);
  const item = yield* itemDoc(id);
  if (item === null) {
    return { item: null, ok: true as const };
  }
  // restoredAt keeps the agent's sync from re-importing an old skip mark for it
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(item._id, { deferredAt: null, restoredAt: at }));
  const next = yield* itemDoc(id);
  return { item: next === null ? null : itemOut(next), ok: true as const };
});

/** An owner decision on a card out for regeneration replaces that regeneration: close the open edit requests. */
const supersedeEdits = Effect.fn("Feed.supersedeEdits")(function* (itemId: string, why: string) {
  const rows = yield* requestsForItem(itemId);
  const at = yield* now;
  yield* Effect.forEach(
    rows.filter((row) => row.kind === "edit" && OPEN_AGENT.includes(row.status)),
    (row) =>
      write((ctx) => ctx.db.patch(row._id, { result: why, status: "canceled", updatedAt: at })),
    { discard: true },
  );
});

/** POST /api/decide: `{ id, action, ... }` (`reason` for a skip, `note`/`images` for an edit, the post fields). */
export const DecideBody = LooseStruct({
  action: Loose,
  caption: Loose,
  id: Text(),
  images: Loose,
  key: Loose,
  note: Loose,
  quoteUrl: Loose,
  reason: Loose,
  scheduleAt: Loose,
  when: Loose,
});
type DecideFields = typeof DecideBody.Type;

const decidePass = Effect.fn("Feed.decidePass")(function* (
  item: Item,
  body: DecideFields,
  cfg: Cfg,
) {
  yield* supersedeEdits(item.id, "skipped instead");
  yield* setDecision(item, { status: "pass" });
  const reason = cleanReason(body.reason);
  const rejection = reason === "" ? null : yield* upsertReason(item.id, reason);
  yield* emit(
    "piece_rejected",
    pieceOf(item),
    { reason: rejection?.reason ?? null, status: "open" },
    cfg.appUrl,
  );
  return rejection === null ? { ok: true as const } : { ok: true as const, rejection };
});

const decideUndo = Effect.fn("Feed.decideUndo")(function* (item: Item, cfg: Cfg) {
  const decision = yield* decisionDoc(item.id);
  if (decision === null) {
    return { ok: true as const };
  }
  const { requestId } = decision;
  if (filled(requestId)) {
    const request = yield* requestDoc(requestId);
    yield* request?.kind === "edit"
      ? supersedeEdits(item.id, "undone by you")
      : Effect.asVoid(cancelRequest(requestId));
  }
  const still = yield* decisionDoc(item.id);
  if (still !== null) {
    yield* deleteDecision(still);
  }
  yield* clearRejection(item.id);
  yield* write((ctx) => ctx.db.patch(item._id, { deferredAt: null }));
  yield* emitUndone(item.id, requestId ?? "", cfg.appUrl);
  return { ok: true as const };
});

/** The edit note: trimmed, or a stand-in when only reference images were attached. */
export const editNote = (value: Json | undefined, images: readonly string[]) => {
  const note = textOf(value).trim().slice(0, 4000);
  if (note !== "") {
    return note;
  }
  return images.length > 0 ? "(see the reference images)" : "";
};

const decideEdit = Effect.fn("Feed.decideEdit")(function* (
  item: Item,
  body: DecideFields,
  cfg: Cfg,
) {
  const images = refKeys(body.images);
  const note = editNote(body.note, images);
  if (note === "") {
    return yield* refuse("describe the edit");
  }
  yield* supersedeEdits(item.id, "replaced by a newer edit request");
  const snap = baselineOf(item);
  const baseline: JsonObject = {
    alts: [...snap.alts],
    aspect: snap.aspect,
    caption: snap.caption,
    kind: snap.kind,
    media: snap.media,
    numbers: snap.numbers,
    quote: snap.quote,
    source: snap.source,
    thumb: snap.thumb,
    title: snap.title,
  };
  const payload: JsonObject =
    images.length > 0
      ? {
          baseline,
          images: [...images],
          piece: item.num ?? null,
          // New edit requests require a change plan on the next agent publish (legacy open ones lack this flag).
          planRequired: true,
          text: note,
          title: item.title,
        }
      : {
          baseline,
          piece: item.num ?? null,
          planRequired: true,
          text: note,
          title: item.title,
        };
  const requestId = yield* newRequest({ itemId: item.id, kind: "edit", payload });
  yield* setDecision(item, { note, requestId, status: "edit" });
  yield* emit(
    "regeneration_requested",
    pieceOf(item),
    { note, requestId, status: "queued" },
    cfg.appUrl,
  );
  return { ok: true as const, relay: true, requestId };
});

const IDEMPOTENCY_KEY = /^[\w-]{8,80}$/u;

const duplicateReply = (request: Req) => ({
  duplicate: true,
  ok: true as const,
  requestId: request.id,
  runAt: iso(request.runAt),
  when: request.scheduleMode ?? null,
});

const STILL_GOING = new Set(["awaiting_owner", "queued", "claimed", "posting", "posted"]);

/**
 * The request an approval repeats, if any: the phone retries a POST after a network drop (same idempotency key), or
 * the same caption is approved again while its post is still on its way.
 */
const repeatedPost = Effect.fn("Feed.repeatedPost")(function* (
  item: Item,
  caption: string,
  key: string | null,
) {
  if (key !== null) {
    const dup = yield* read((ctx) =>
      ctx.db
        .query("requests")
        .withIndex("byIdempotency", (q) => q.eq("idempotencyKey", key))
        .first(),
    );
    if (dup !== null) {
      return dup;
    }
  }
  const previous = yield* decisionDoc(item.id);
  const previousRequest =
    previous !== null && filled(previous.requestId) ? yield* requestDoc(previous.requestId) : null;
  const same =
    previous !== null &&
    previousRequest !== null &&
    previous.caption === caption &&
    STILL_GOING.has(previousRequest.status);
  return same ? previousRequest : null;
});

const decidePost = Effect.fn("Feed.decidePost")(function* (
  item: Item,
  body: DecideFields,
  cfg: Cfg,
) {
  const caption = textOf(body.caption).trim();
  if (caption === "") {
    return yield* refuse("caption is empty");
  }
  if (xLength(caption) > cfg.captionMax) {
    return yield* refuse(`caption is over ${cfg.captionMax} characters`);
  }
  const key = stringOrNull(body.key);
  const idempotencyKey = key !== null && IDEMPOTENCY_KEY.test(key) ? key : null;
  // If the first try landed, hand back that request instead of queueing a second post.
  const repeated = yield* repeatedPost(item, caption, idempotencyKey);
  if (repeated !== null) {
    return duplicateReply(repeated);
  }
  // quote post: the app sends quoteUrl (editable or clearable in the post sheet); anything that isn't an X post link is refused
  const rawQuote = textOf(body.quoteUrl).trim();
  const quote = rawQuote === "" ? null : quoteUrl(rawQuote);
  if (rawQuote !== "" && quote === null) {
    return yield* refuse("the quote link must be an X post link");
  }
  const when = yield* resolveWhen({ scheduleAt: body.scheduleAt, when: body.when }, cfg);
  yield* supersedeEdits(item.id, "approved instead");
  const base = { caption, media: item.media ?? null, num: item.num ?? null, title: item.title };
  const payload: JsonObject = quote === null ? base : { ...base, quoteUrl: quote };
  const requestId = yield* newRequest({
    idempotencyKey,
    itemId: item.id,
    kind: "post",
    payload,
    runAt: when.runAt,
    scheduleMode: when.mode,
  });
  const status = when.mode === "now" ? "queued" : "scheduled";
  yield* setDecision(item, {
    caption,
    requestId,
    scheduleAt: when.mode === "now" ? null : when.runAt,
    status,
  });
  yield* emit(
    "piece_approved",
    pieceOf(item),
    { requestId, runAt: iso(when.runAt), status },
    cfg.appUrl,
  );
  return { ok: true as const, requestId, runAt: iso(when.runAt), when: when.mode };
});

/** What a swipe answers: every field one of the actions sets (a skip, an edit request, a queued post...). */
export interface Decided {
  readonly duplicate?: boolean;
  readonly ok: true;
  readonly rejection?: ReturnType<typeof rejectionOut>;
  readonly relay?: boolean;
  readonly requestId?: string;
  readonly runAt?: string | null;
  readonly when?: WhenMode | null;
}

/** The owner's swipe on a card: skip, undo, ask for an edit, or approve the post. */
export const decide = Effect.fn("Feed.decide")(function* (
  body: DecideFields,
  cfg: Cfg,
): Effect.fn.Return<Decided, Refused, Reader | Writer> {
  const item = yield* itemDoc(body.id);
  if (item === null) {
    return yield* refuse("unknown item", 404);
  }
  if (body.action === "pass") {
    return yield* decidePass(item, body, cfg);
  }
  if (body.action === "undo") {
    return yield* decideUndo(item, cfg);
  }
  if (body.action === "edit") {
    return yield* decideEdit(item, body, cfg);
  }
  if (body.action === "post") {
    return yield* decidePost(item, body, cfg);
  }
  return yield* refuse("unknown action");
});

/** Owner: thread-level events reuse the same outbox. */
export const emitThread = Effect.fn("Feed.emitThread")(function* (
  event: "piece_approved" | "piece_rejected" | "regeneration_requested",
  threadId: string,
  fields: { note?: string; requestId?: string; runAt?: string | null; status?: string },
  cfg: Cfg,
) {
  const thread = yield* threadDoc(threadId);
  if (thread !== null) {
    yield* emit(event, threadPiece(thread), fields, cfg.appUrl);
  }
});

// ---- agent: upsert drafts ----
const ID = /^[\w.-]{1,120}$/u;
const KEY = /^[\w./-]{1,300}$/u;

type CleanRow = Omit<
  Item,
  "_creationTime" | "_id" | "decided" | "edited" | "id" | "quote" | "revision"
>;

/** The first of media/thumb that is set but not a safe stored-object key, if any. */
const badKeyField = (raw: JsonObject) =>
  (["media", "thumb"] as const).find((name) => {
    const value = raw[name];
    if (value === null || value === undefined) {
      return false;
    }
    const key = textOf(value);
    return !KEY.test(key) || key.includes("..");
  });

const kindOf = (raw: JsonObject) => {
  if (raw.kind === "video" || raw.kind === "text") {
    return raw.kind;
  }
  return Predicate.isTruthy(raw.media) ? "still" : "text";
};

/** A stored-object key the agent sent, or null when it sent none. */
const keyOf = (value: Json | undefined) => (Predicate.isTruthy(value) ? textOf(value) : null);

const cleanRow = (raw: JsonObject, at: number): CleanRow => {
  const created = Predicate.isTruthy(raw.created)
    ? new Date(textOf(raw.created)).getTime()
    : Number.NaN;
  const num = raw.num === null ? Number.NaN : numberOf(raw.num);
  const aspect = numberOf(raw.aspect);
  const version = numberOf(raw.version);
  return {
    alts: textsOf(raw.alts)
      .filter((alt) => alt.trim() !== "")
      .map((alt) => alt.slice(0, 25_000))
      .slice(0, 12),
    aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : null,
    batch: raw.batch === null || raw.batch === undefined ? null : textOf(raw.batch, 200),
    caption: textOf(raw.caption, 25_000),
    created: Number.isNaN(created) ? at : created,
    kind: kindOf(raw),
    media: keyOf(raw.media),
    num: Number.isFinite(num) ? Math.trunc(num) : null,
    numbers: textOf(raw.numbers, 8000),
    source: textOf(raw.source, 2000),
    thumb: keyOf(raw.thumb),
    title: textOf(raw.title, 300),
    version: Number.isNaN(version) ? 0 : Math.trunc(version),
  };
};

interface Cleaned {
  readonly raw: JsonObject;
  readonly row: CleanRow;
}

const cleanItem = Effect.fn("Feed.cleanItem")(function* (entry: Json, at: number) {
  // Anything but an object has no id, so it is refused below like an object without one.
  const raw = recordOf(entry);
  if (!ID.test(textOf(raw.id))) {
    return yield* refuse(`bad id ${JSON.stringify(raw.id) ?? "undefined"}`);
  }
  const badField = badKeyField(raw);
  if (badField !== undefined) {
    return yield* refuse(`${textOf(raw.id)}: bad ${badField} key`);
  }
  return { raw, row: cleanRow(raw, at) } satisfies Cleaned;
});

const cleanQuote = (raw: Json | undefined): Quote | null => {
  if (!isJsonObject(raw)) {
    return null;
  }
  const url = quoteUrl(raw.url);
  return url === null
    ? null
    : {
        handle: textOf(raw.handle, 60),
        name: textOf(raw.name, 120),
        text: textOf(raw.text, 1200),
        url,
      };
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
const revisionLanded = Effect.fn("Feed.revisionLanded")(function* (have: Item, row: CleanRow) {
  if (have.version !== row.version || !sameContent(have, row)) {
    return true;
  }
  const decision = yield* decisionDoc(have.id);
  const request =
    decision !== null && filled(decision.requestId) ? yield* requestDoc(decision.requestId) : null;
  return request !== null && request.kind === "edit" && request.status !== "queued";
});

interface UpsertCounts {
  readonly added: number;
  readonly landed: number;
  readonly updated: number;
}

/** Is a regeneration of this item still open (an edit decision, or an open edit request)? */
const awaitsRevision = Effect.fn("Feed.awaitsRevision")(function* (
  id: string,
  decision: Decision | null,
) {
  if (decision?.status === "edit") {
    return true;
  }
  const requests = yield* requestsForItem(id);
  return requests.some((request) => request.kind === "edit" && OPEN_AGENT.includes(request.status));
});

/** What the agent's sync says already happened to a piece outside the app (skipped or posted), if anything. */
interface Handled {
  readonly status: "pass" | "posted";
  readonly tweetUrl: string | null;
}

/** Open edit request for this item, if any. */
const openEditRequest = Effect.fn("Feed.openEditRequest")(function* (itemId: string) {
  const requests = yield* requestsForItem(itemId);
  return (
    requests.find((request) => request.kind === "edit" && OPEN_AGENT.includes(request.status)) ??
    null
  );
});

/**
 * While a planRequired edit is open, every publish must carry a valid change plan that matches the baseline.
 * Returns the revision summary to stamp on the card when the revision lands; null when no plan was required.
 */
const requireChangePlan = Effect.fn("Feed.requireChangePlan")(function* (
  have: Item,
  raw: JsonObject,
  row: CleanRow,
) {
  const request = yield* openEditRequest(have.id);
  if (request === null) {
    return null;
  }
  const payload = payloadOf(request);
  if (!planRequiredOf(payload)) {
    return null;
  }
  const decoded = decodeChangePlan(raw.changePlan);
  if (Predicate.isString(decoded)) {
    return yield* refuse(decoded);
  }
  const baseline = decodeBaseline(payload.baseline) ?? baselineOf(have);
  const proposedQuote = raw.quote === undefined ? (have.quote ?? null) : cleanQuote(raw.quote);
  const proposed: Proposed = {
    alts: row.alts,
    aspect: row.aspect ?? null,
    caption: row.caption,
    kind: row.kind,
    media: row.media ?? null,
    numbers: row.numbers,
    quote: proposedQuote,
    source: row.source,
    thumb: row.thumb ?? null,
    title: row.title,
  };
  const checked = yield* enforceChangePlan(decoded, baseline, proposed);
  yield* storeAcceptedPlan(request, decoded);
  return revisionSummaryOf(decoded, baseline, proposed, checked.imageChanged, checked.thumbChanged);
});

const updateExisting = Effect.fn("Feed.updateExisting")(function* (
  have: Item,
  row: CleanRow,
  handled: Handled | null,
  revision: RevisionSummary | null,
) {
  const decision = yield* decisionDoc(have.id);
  const awaitingRevision = yield* awaitsRevision(have.id, decision);
  const changed = have.version !== row.version;
  const landed = awaitingRevision && (yield* revisionLanded(have, row));
  if (changed || landed) {
    const at = yield* now;
    yield* write((ctx) => ctx.db.patch(have._id, { ...row, updatedAt: at }));
  }
  if (landed) {
    yield* landRevision(have.id, "new version synced", revision);
  } else if (
    !changed &&
    handled !== null &&
    decision === null &&
    !(handled.status === "pass" && isSet(have.restoredAt))
  ) {
    yield* setDecision(have, { note: "imported", ...handled });
  }
  return { added: 0, landed: landed ? 1 : 0, updated: changed ? 1 : 0 } satisfies UpsertCounts;
});

const insertNew = Effect.fn("Feed.insertNew")(function* (
  id: string,
  row: CleanRow,
  quote: Quote | null,
  handled: Handled | null,
) {
  const at = yield* now;
  yield* write((ctx) =>
    ctx.db.insert("items", { ...row, decided: false, edited: false, id, quote, updatedAt: at }),
  );
  const have = yield* itemDoc(id);
  if (handled !== null && have !== null) {
    yield* setDecision(have, { note: "imported", ...handled });
  }
  return { added: 1, landed: 0, updated: 0 } satisfies UpsertCounts;
});

const handledOf = (raw: JsonObject): Handled | null =>
  raw.handled === "pass" || raw.handled === "posted"
    ? { status: raw.handled, tweetUrl: stringOrNull(raw.tweetUrl) }
    : null;

const upsertOne = Effect.fn("Feed.upsertOne")(function* ({ raw, row }: Cleaned) {
  const id = textOf(raw.id);
  const handled = handledOf(raw);
  const have = yield* itemDoc(id);
  if (have === null) {
    return yield* insertNew(id, row, cleanQuote(raw.quote), handled);
  }
  // Open regenerations that require a plan refuse here before any write.
  const revision = yield* requireChangePlan(have, raw, row);
  const counts = yield* updateExisting(have, row, handled, revision);
  // quote: sent only for pieces whose meta has one ({url, handle, name, text}, or null to clear); written whatever the version
  const current = yield* itemDoc(id);
  if (raw.quote !== undefined && current !== null) {
    yield* write((ctx) => ctx.db.patch(current._id, { quote: cleanQuote(raw.quote) }));
  }
  return counts;
});

/** Stored-object keys the drafts point at that were never committed. */
const missingMedia = Effect.fn("Feed.missingMedia")(function* (cleaned: readonly Cleaned[]) {
  const keys = [...new Set(cleaned.flatMap(({ row }) => [row.media, row.thumb]).filter(filled))];
  const stored = yield* Effect.forEach(
    keys,
    (key) =>
      read((ctx) =>
        ctx.db
          .query("media")
          .withIndex("byKey", (q) => q.eq("key", key))
          .unique(),
      ),
    { concurrency: "unbounded" },
  );
  return keys.filter((_key, index) => stored[index] === null);
});

/** The agent's draft sync: validates every entry first, then upserts them in list order. */
export const upsertItems = Effect.fn("Feed.upsertItems")(function* (list: Json | undefined) {
  if (!isJsonList(list)) {
    return yield* refuse("items must be a list");
  }
  if (list.length > 200) {
    return yield* refuse("200 items per call at most");
  }
  const at = yield* now;
  const cleaned = yield* Effect.forEach(list, (entry) => cleanItem(entry, at));
  const missing = yield* missingMedia(cleaned);
  if (missing.length > 0) {
    return yield* refuse(`media not uploaded yet: ${missing.slice(0, 5).join(", ")}`);
  }
  // One after another: a later entry for the same id sees the earlier one.
  const counts = yield* Effect.forEach(cleaned, upsertOne);
  return {
    added: counts.reduce((sum, count) => sum + count.added, 0),
    landed: counts.reduce((sum, count) => sum + count.landed, 0),
    ok: true as const,
    updated: counts.reduce((sum, count) => sum + count.updated, 0),
  };
});

/** The agent's check-in, shown on the status line. */
export const heartbeat = Effect.fn("Feed.heartbeat")(function* (info: Json | undefined) {
  const row = yield* read((ctx) =>
    ctx.db
      .query("kv")
      .withIndex("byK", (q) => q.eq("k", "agent"))
      .unique(),
  );
  const value = info ?? {};
  const at = yield* now;
  yield* row === null
    ? write((ctx) => ctx.db.insert("kv", { at, k: "agent", v: value }))
    : write((ctx) => ctx.db.patch(row._id, { at, v: value }));
  return { ok: true as const };
});

/** The thread a request belongs to, from its payload (threads use `threadId`, thread edits `thread`). */
const threadIdOf = (request: Req | null) => {
  const payload = payloadOf(request);
  return stringOrNull(payload.threadId) ?? stringOrNull(payload.thread);
};

const requestCard = (request: Req) => ({
  created: iso(request.createdAt),
  id: request.id,
  kind: request.kind,
  payload: payloadOf(request),
  result: request.result ?? null,
  runAt: iso(request.runAt),
  status: request.status,
  updated: iso(request.updatedAt),
  when: request.scheduleMode ?? null,
});

const decisionCard = (decision: Decision) => ({
  caption: decision.caption ?? null,
  error: decision.error ?? null,
  note: decision.note ?? null,
  requestId: decision.requestId ?? null,
  scheduleAt: iso(decision.scheduleAt),
  status: decision.status,
  tweetUrl: decision.tweetUrl ?? null,
});

/** Where a draft is now: in the swipe queue, skipped, or its decision's status (queued, scheduled, posted...). */
const whereOf = (decision: Decision | null) => {
  if (decision === null) {
    return "queue";
  }
  return decision.status === "pass" && !filled(decision.requestId) ? "skipped" : decision.status;
};

const itemCard = Effect.fn("Feed.itemCard")(function* (item: Item) {
  const [decision, rejection] = yield* Effect.all(
    [decisionDoc(item.id), rejectionForItem(item.id)],
    { concurrency: "unbounded" },
  );
  return {
    ...itemOut(item),
    decision: decision === null ? null : decisionCard(decision),
    rejection: rejection === null ? null : rejectionOut(rejection),
    where: whereOf(decision),
  };
});

/** Which card a details sheet asks about. */
export interface DetailTarget {
  readonly itemId?: string | null;
  readonly requestId?: string | null;
  readonly threadId?: string | null;
}

/**
 * Everything about one card, for the details sheet the Activity list opens: the draft, its decision, the request
 * behind it, a rejection reason, and where it is now (in the swipe queue, out for regeneration, scheduled, posted...).
 */
export const cardDetail = Effect.fn("Feed.cardDetail")(function* (target: DetailTarget) {
  const request = filled(target.requestId) ? yield* requestDoc(target.requestId) : null;
  const itemId = target.itemId ?? request?.itemId ?? null;
  const threadId = target.threadId ?? threadIdOf(request);
  const requestOut = request === null ? null : requestCard(request);
  if (filled(itemId)) {
    const item = yield* itemDoc(itemId);
    const card = item === null ? null : yield* itemCard(item);
    return { item: card, request: requestOut, thread: null };
  }
  const thread = filled(threadId) ? yield* threadDoc(threadId) : null;
  const threadCard = thread === null ? null : yield* threadOut(thread);
  return { item: null, request: requestOut, thread: threadCard };
});
