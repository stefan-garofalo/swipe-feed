// Agent-facing read/write over drafts, decisions and the posting queue (Bearer AGENT_TOKEN on the Next.js side).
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
  mediaPath,
  now,
  requestDoc,
  requestsForItem,
  requestsIn,
  setDecision,
} from "./db";
import type { Decision, Item, Req } from "./db";
import { read, write } from "./effect/services";
import { refuse } from "./errors";
import {
  isJsonList,
  isJsonObject,
  Loose,
  LooseStruct,
  stringOrNull,
  textOf,
  textsOf,
} from "./json";
import type { Json } from "./json";
import { clampInt, clearRejection } from "./rejections";
import {
  cancelRequest,
  IN_FLIGHT,
  isPostKind,
  markPosted,
  OPEN_AGENT,
  payloadOf,
  QUEUE_STATUSES,
  reschedule,
} from "./requests";
import { zoned } from "./schedule/slots";
import { quoteUrl, xLength } from "./text";

type Quote = NonNullable<Item["quote"]>;

const pad = (value: number) => String(value).padStart(2, "0");

/** Wall-clock string in the posting time zone (default Europe/Rome). */
export const localSlot = (at: number | null | undefined, timeZone: string) => {
  if (at === null || at === undefined) {
    return null;
  }
  const z = zoned(at, timeZone);
  return `${z.y}-${pad(z.m)}-${pad(z.d)} ${pad(z.h)}:${pad(z.mi)} ${timeZone}`;
};

const BAD_QUOTE_LINK = "the quote link must be an X post link";

/** The quote the agent set: a link, an object with a url, or null to clear it. */
const cleanQuote = Effect.fn("Agent.cleanQuote")(function* (raw: Json | undefined) {
  if (raw === null) {
    return null;
  }
  if (Predicate.isString(raw)) {
    const url = quoteUrl(raw);
    return url === null
      ? yield* refuse(BAD_QUOTE_LINK)
      : ({ handle: "", name: "", text: "", url } satisfies Quote);
  }
  // A list is an object without a url, so it clears the quote like {url: null}.
  if (isJsonList(raw)) {
    return null;
  }
  if (isJsonObject(raw)) {
    if (raw.url === null || raw.url === undefined || raw.url === "") {
      return null;
    }
    const url = quoteUrl(raw.url);
    if (url === null) {
      return yield* refuse(BAD_QUOTE_LINK);
    }
    return {
      handle: textOf(raw.handle, 60),
      name: textOf(raw.name, 120),
      text: textOf(raw.text, 1200),
      url,
    } satisfies Quote;
  }
  return yield* refuse("bad quote");
});

const decisionOut = (decision: Decision | null, timeZone: string) =>
  decision === null
    ? null
    : {
        caption: decision.caption ?? null,
        error: decision.error ?? null,
        note: decision.note ?? null,
        requestId: decision.requestId ?? null,
        scheduleAt: iso(decision.scheduleAt),
        scheduleAtLocal: localSlot(decision.scheduleAt, timeZone),
        status: decision.status,
        tweetUrl: decision.tweetUrl ?? null,
        updatedAt: iso(decision.updatedAt),
        xTweetId: decision.xTweetId ?? null,
      };

const requestOut = (request: Req | null, timeZone: string) =>
  request === null
    ? null
    : {
        attempts: request.attempts,
        id: request.id,
        kind: request.kind,
        postedAt: iso(request.postedAt),
        result: request.result ?? null,
        runAt: iso(request.runAt),
        runAtLocal: localSlot(request.runAt, timeZone),
        scheduleMode: request.scheduleMode ?? null,
        status: request.status,
        xTweetId: request.xTweetId ?? null,
      };

interface Bundle {
  readonly decision: Decision | null;
  readonly item: Item;
  readonly request: Req | null;
}

const detail = ({ decision, item, request }: Bundle, timeZone: string) => {
  const scheduled = decision?.scheduleAt ?? request?.runAt ?? null;
  return {
    ...itemOut(item),
    decision: decisionOut(decision, timeZone),
    mediaKey: item.media ?? null,
    request: requestOut(request, timeZone),
    restoredAt: iso(item.restoredAt),
    scheduledAt: iso(scheduled),
    scheduledAtLocal: localSlot(scheduled, timeZone),
    status: decision?.status ?? null,
    threadId: item.threadId ?? null,
    thumbKey: item.thumb ?? null,
    tweetUrl: decision?.tweetUrl ?? null,
    updatedAt: iso(item.updatedAt),
  };
};

const bundleOf = Effect.fn("Agent.bundleOf")(function* (item: Item) {
  const decision = yield* decisionDoc(item.id);
  const request =
    decision !== null && filled(decision.requestId) ? yield* requestDoc(decision.requestId) : null;
  return { decision, item, request } satisfies Bundle;
});

const loadBundle = Effect.fn("Agent.loadBundle")(function* (id: string) {
  const item = yield* itemDoc(id);
  return item === null ? null : yield* bundleOf(item);
});

export interface ListArgs {
  readonly batch?: string | null;
  readonly limit?: string | null;
  readonly offset?: string | null;
  readonly status?: string | null;
}

const newestFirst = (left: Item, right: Item) =>
  right.created - left.created || (right.num ?? 0) - (left.num ?? 0);

const candidates = Effect.fn("Agent.candidates")(function* ({ batch, status }: ListArgs) {
  if (status === "undecided" || status === "draft") {
    return yield* read((ctx) =>
      ctx.db
        .query("items")
        .withIndex("byDecided", (q) => q.eq("decided", false))
        .collect(),
    );
  }
  if (filled(status)) {
    const decisions = yield* read((ctx) =>
      ctx.db
        .query("decisions")
        .withIndex("byStatus", (q) => q.eq("status", status))
        .collect(),
    );
    const items = yield* Effect.forEach(decisions, (decision) => itemDoc(decision.itemId), {
      concurrency: "unbounded",
    });
    return items.filter((item) => item !== null);
  }
  if (filled(batch)) {
    return yield* read((ctx) =>
      ctx.db
        .query("items")
        .withIndex("byBatch", (q) => q.eq("batch", batch))
        .collect(),
    );
  }
  return yield* read((ctx) => ctx.db.query("items").withIndex("byCreated").order("desc").collect());
});

/** GET /api/agent/items, with optional ?batch=&status=&limit=&offset= */
export const listItems = Effect.fn("Agent.listItems")(function* (args: ListArgs, timeZone: string) {
  const limit = clampInt(args.limit, 100, 1, 200);
  const offset = clampInt(args.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const found = yield* candidates(args);
  const rows = found
    .filter((item) => !filled(args.batch) || item.batch === args.batch)
    .toSorted(newestFirst)
    .slice(offset, offset + limit);
  const bundles = yield* Effect.forEach(rows, bundleOf, { concurrency: "unbounded" });
  const items = bundles.map((bundle) => detail(bundle, timeZone));
  return { items, limit, offset, timeZone };
});

export const getItem = Effect.fn("Agent.getItem")(function* (id: string, timeZone: string) {
  const bundle = yield* loadBundle(id);
  return bundle === null
    ? yield* refuse("unknown item", 404)
    : { item: detail(bundle, timeZone), timeZone };
});

/** PATCH /api/agent/items/[id]: any of the draft fields, the quote, a new time, or a decision. */
export const PatchBody = LooseStruct({
  alts: Loose,
  caption: Loose,
  decision: Loose,
  numbers: Loose,
  quote: Loose,
  quoteUrl: Loose,
  scheduleAt: Loose,
  scheduled_at: Loose,
  source: Loose,
  title: Loose,
  tweetUrl: Loose,
  tweet_url: Loose,
});
type PatchFields = typeof PatchBody.Type;

type ItemPatch = Partial<Omit<Item, "_creationTime" | "_id">>;

const TEXT_FIELDS = [
  ["title", 300],
  ["numbers", 8000],
  ["source", 2000],
] as const;

const fieldPatch = Effect.fn("Agent.fieldPatch")(function* (body: PatchFields, captionMax: number) {
  const patch: ItemPatch = {};
  let touched = false;
  if (body.caption !== undefined) {
    const caption = textOf(body.caption);
    if (xLength(caption) > captionMax) {
      return yield* refuse(`caption is over ${captionMax} characters`);
    }
    patch.caption = caption.slice(0, 25_000);
    touched = true;
  }
  for (const [field, max] of TEXT_FIELDS) {
    const value = body[field];
    if (value !== undefined) {
      patch[field] = textOf(value, max);
      touched = true;
    }
  }
  if (body.alts !== undefined) {
    if (!isJsonList(body.alts)) {
      return yield* refuse("alts must be a list of strings");
    }
    patch.alts = textsOf(body.alts)
      .filter((alt) => alt.trim() !== "")
      .map((alt) => alt.slice(0, 25_000))
      .slice(0, 12);
    touched = true;
  }
  if (body.quote !== undefined || body.quoteUrl !== undefined) {
    patch.quote = yield* cleanQuote(body.quote === undefined ? body.quoteUrl : body.quote);
    touched = true;
  }
  return { patch, touched };
});

/** Keep a queued/scheduled post's payload in sync when its caption, quote or title changes. */
const syncQueuedPost = Effect.fn("Agent.syncQueuedPost")(function* (
  bundle: Bundle,
  body: PatchFields,
  patch: ItemPatch,
) {
  const { decision, request } = bundle;
  if (request === null || request.kind !== "post" || !IN_FLIGHT.includes(request.status)) {
    return;
  }
  const payload: Record<string, Json> = Object.fromEntries(Object.entries(payloadOf(request)));
  if (body.caption !== undefined) {
    payload.caption = patch.caption ?? "";
  }
  if (body.quote !== undefined || body.quoteUrl !== undefined) {
    if (patch.quote === null || patch.quote === undefined) {
      delete payload.quoteUrl;
    } else {
      payload.quoteUrl = patch.quote.url;
    }
  }
  if (body.title !== undefined) {
    payload.title = patch.title ?? "";
  }
  const at = yield* now;
  yield* write((ctx) => ctx.db.patch(request._id, { payload, updatedAt: at }));
  if (decision !== null && body.caption !== undefined) {
    yield* write((ctx) =>
      ctx.db.patch(decision._id, { caption: patch.caption ?? "", updatedAt: at }),
    );
  }
});

/** Undo: cancel what the decision started and put the item back among the drafts. */
const undoDecision = Effect.fn("Agent.undoDecision")(function* ({
  decision,
  item,
  request,
}: Bundle) {
  if (
    decision !== null &&
    filled(decision.requestId) &&
    request !== null &&
    request.kind !== "edit"
  ) {
    yield* cancelRequest(decision.requestId);
  }
  const at = yield* now;
  if (request?.kind === "edit" && OPEN_AGENT.includes(request.status)) {
    yield* write((ctx) =>
      ctx.db.patch(request._id, {
        result: "undone by your agent",
        status: "canceled",
        updatedAt: at,
      }),
    );
  }
  const still = yield* decisionDoc(item.id);
  if (still !== null) {
    yield* deleteDecision(still);
  }
  yield* clearRejection(item.id);
  yield* write((ctx) => ctx.db.patch(item._id, { deferredAt: null, updatedAt: at }));
});

/** Skip: cancel a post still on its way, then record the pass. */
const passDecision = Effect.fn("Agent.passDecision")(function* ({
  decision,
  item,
  request,
}: Bundle) {
  if (
    decision !== null &&
    filled(decision.requestId) &&
    IN_FLIGHT.includes(request?.status ?? "")
  ) {
    yield* cancelRequest(decision.requestId);
  }
  const fresh = yield* itemDoc(item.id);
  if (fresh !== null) {
    yield* setDecision(fresh, { status: "pass" });
  }
});

/** Record a failed/waiting quote as posted with its X link (no API call, no push). */
const postedDecision = Effect.fn("Agent.postedDecision")(function* (
  bundle: Bundle,
  tweetUrlRaw: Json | undefined,
  cfg: Cfg,
) {
  const { request } = bundle;
  if (request === null || request.kind !== "post") {
    return yield* refuse("item has no post request to mark posted", 409);
  }
  return yield* markPosted(request, tweetUrlRaw, cfg.appUrl);
});

const applyDecision = (
  bundle: Bundle,
  value: Json | undefined,
  tweetUrlRaw: Json | undefined,
  cfg: Cfg,
) => {
  if (value === null || value === "undo" || value === "draft") {
    return undoDecision(bundle);
  }
  if (value === "pass" || value === "skip") {
    return passDecision(bundle);
  }
  if (value === "posted") {
    return postedDecision(bundle, tweetUrlRaw, cfg);
  }
  return refuse("decision must be 'pass', 'undo', 'posted', or null");
};

/** PATCH /api/agent/items/[id]: partial update of draft fields, quote, schedule, or decision. */
export const patchItem = Effect.fn("Agent.patchItem")(function* (
  id: string,
  body: PatchFields,
  cfg: Cfg,
) {
  const bundle = yield* loadBundle(id);
  if (bundle === null) {
    return yield* refuse("unknown item", 404);
  }
  const fields = yield* fieldPatch(body, cfg.captionMax);
  if (fields.touched) {
    const at = yield* now;
    yield* write((ctx) => ctx.db.patch(bundle.item._id, { ...fields.patch, updatedAt: at }));
    yield* syncQueuedPost(bundle, body, fields.patch);
  }
  const scheduleRaw = body.scheduled_at === undefined ? body.scheduleAt : body.scheduled_at;
  if (scheduleRaw !== undefined) {
    const { request } = bundle;
    if (Number.isNaN(new Date(textOf(scheduleRaw)).getTime())) {
      return yield* refuse("bad schedule time");
    }
    if (request === null || !IN_FLIGHT.includes(request.status) || !isPostKind(request.kind)) {
      return yield* refuse("item has no queued/scheduled post to reschedule", 409);
    }
    if (request.status !== "queued") {
      return yield* refuse("already started — cannot reschedule", 409);
    }
    yield* reschedule(request, scheduleRaw);
  }
  const tweetUrlRaw = body.tweetUrl === undefined ? body.tweet_url : body.tweetUrl;
  if (body.decision !== undefined) {
    yield* applyDecision(bundle, body.decision, tweetUrlRaw, cfg);
  } else if (tweetUrlRaw !== undefined) {
    return yield* refuse("tweetUrl requires decision: 'posted'");
  }
  if (!fields.touched && scheduleRaw === undefined && body.decision === undefined) {
    return yield* refuse("no fields to update");
  }
  const next = yield* loadBundle(id);
  return {
    item: next === null ? null : detail(next, cfg.timeZone),
    ok: true as const,
    timeZone: cfg.timeZone,
  };
});

const UNDELETABLE = new Set([
  "awaiting_owner",
  "failed",
  "posted",
  "posting",
  "queued",
  "scheduled",
]);

/** DELETE /api/agent/items/[id]: remove a draft (or skipped) item; refuses posted and in-flight posts. */
export const deleteItem = Effect.fn("Agent.deleteItem")(function* (id: string) {
  const bundle = yield* loadBundle(id);
  if (bundle === null) {
    return yield* refuse("unknown item", 404);
  }
  const { decision, request } = bundle;
  const status = decision?.status;
  if (filled(status) && status !== "pass" && status !== "edit") {
    if (
      request !== null &&
      (IN_FLIGHT.includes(request.status) || request.status === "awaiting_owner")
    ) {
      return yield* refuse("cancel the queued post first (or set decision to undo)", 409);
    }
    if (UNDELETABLE.has(status)) {
      return yield* refuse(`cannot delete item with status ${status}`, 409);
    }
  }
  const at = yield* now;
  const edits = yield* requestsForItem(id);
  yield* Effect.forEach(
    edits.filter((row) => row.kind === "edit" && OPEN_AGENT.includes(row.status)),
    (row) =>
      write((ctx) =>
        ctx.db.patch(row._id, { result: "item deleted", status: "canceled", updatedAt: at }),
      ),
    { discard: true },
  );
  // Drop it from any draft thread that uses it
  const drafts = yield* read((ctx) =>
    ctx.db
      .query("threads")
      .withIndex("byStatus", (q) => q.eq("status", "draft"))
      .collect(),
  );
  yield* Effect.forEach(
    drafts.filter((thread) => thread.parts.some((part) => part.itemId === id)),
    (thread) =>
      write((ctx) =>
        ctx.db.patch(thread._id, {
          parts: thread.parts.filter((part) => part.itemId !== id),
          updatedAt: at,
        }),
      ),
    { discard: true },
  );
  if (decision !== null) {
    yield* write((ctx) => ctx.db.delete(decision._id));
  }
  yield* clearRejection(id);
  yield* write((ctx) => ctx.db.delete(bundle.item._id));
  return { deleted: id, ok: true as const };
});

/** One queued post or thread with its decision and item, as the agent's queue lists it. */
const queueEntry = Effect.fn("Agent.queueEntry")(function* (row: Req, timeZone: string) {
  const [decision, item] = yield* Effect.all(
    [
      read((ctx) =>
        ctx.db
          .query("decisions")
          .withIndex("byRequest", (q) => q.eq("requestId", row.id))
          .first(),
      ),
      filled(row.itemId) ? itemDoc(row.itemId) : Effect.succeed(null),
    ],
    { concurrency: "unbounded" },
  );
  const payload = payloadOf(row);
  const caption = stringOrNull(payload.caption) ?? decision?.caption;
  return {
    attempts: row.attempts,
    caption: filled(caption) ? caption : null,
    createdAt: iso(row.createdAt),
    decisionStatus: decision?.status ?? null,
    itemId: row.itemId ?? null,
    kind: row.kind,
    num: item?.num ?? null,
    quoteUrl: stringOrNull(payload.quoteUrl),
    requestId: row.id,
    result: row.result ?? null,
    runAt: iso(row.runAt),
    runAtLocal: localSlot(row.runAt, timeZone),
    scheduleMode: row.scheduleMode ?? null,
    status: row.status,
    thumb: mediaPath(item?.thumb) ?? mediaPath(item?.media),
    title: item?.title ?? stringOrNull(payload.title),
    updatedAt: iso(row.updatedAt),
    xTweetId: row.xTweetId ?? null,
  };
});

/** GET /api/agent/queue: queued/scheduled posts and owner hand-offs in time order with local slot times. */
export const queue = Effect.fn("Agent.queue")(function* (timeZone: string) {
  const rows = yield* requestsIn(QUEUE_STATUSES);
  const posts = rows
    .filter((row) => isPostKind(row.kind))
    .toSorted(
      (left, right) => (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt,
    );
  const out = yield* Effect.forEach(posts, (row) => queueEntry(row, timeZone), {
    concurrency: "unbounded",
  });
  return { queue: out, timeZone };
});
