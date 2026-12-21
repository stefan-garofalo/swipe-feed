// Agent-facing read/write over drafts, decisions and the posting queue (Bearer AGENT_TOKEN on the Next.js side).
import type { MutationCtx } from "../_generated/server";
import { finite, isList, isRecord, isText, record, texts } from "../../src/lib/json";
import type { Json, JsonRecord } from "../../src/lib/json";
import { zoned } from "../../src/lib/schedule/hot-hours";
import { quoteUrl, xLength } from "../../src/lib/x/text";
import type { Cfg } from "./config";
import {
  decisionDoc,
  deleteDecision,
  fail,
  iso,
  itemDoc,
  itemOut,
  mediaPath,
  requestDoc,
  setDecision,
} from "./db";
import type { Ctx, Decision, Item, Req } from "./db";
import { clearRejection } from "./rejections";
import { cancelRequest, IN_FLIGHT, isPostKind, OPEN_AGENT, reschedule } from "./requests";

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

const cleanQuote = (raw: Json | undefined): Quote | null | { error: string } => {
  if (raw === null) {
    return null;
  }
  if (isText(raw)) {
    const url = quoteUrl(raw);
    return url
      ? { handle: "", name: "", text: "", url }
      : { error: "the quote link must be an X post link" };
  }
  // A list is an object without a url, so it clears the quote like {url: null}.
  if (isRecord(raw) || isList(raw)) {
    const quote = record(raw);
    if (quote.url === null || quote.url === undefined || quote.url === "") {
      return null;
    }
    const url = quoteUrl(quote.url);
    if (!url) {
      return { error: "the quote link must be an X post link" };
    }
    return {
      handle: String(quote.handle ?? "").slice(0, 60),
      name: String(quote.name ?? "").slice(0, 120),
      text: String(quote.text ?? "").slice(0, 1200),
      url,
    };
  }
  return { error: "bad quote" };
};

const decisionOut = (decision: Decision | null, timeZone: string) =>
  decision
    ? {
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
      }
    : null;

const requestOut = (request: Req | null, timeZone: string) =>
  request
    ? {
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
      }
    : null;

interface Bundle {
  decision: Decision | null;
  item: Item;
  request: Req | null;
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

const bundleOf = async (ctx: Ctx, item: Item): Promise<Bundle> => {
  const decision = await decisionDoc(ctx, item.id);
  const request = decision?.requestId ? await requestDoc(ctx, decision.requestId) : null;
  return { decision, item, request };
};

const loadBundle = async (ctx: Ctx, id: string) => {
  const item = await itemDoc(ctx, id);
  return item ? bundleOf(ctx, item) : null;
};

interface ListArgs {
  batch?: string | null;
  limit?: string | null;
  offset?: string | null;
  status?: string | null;
}

const clampInt = (value: string | null | undefined, fallback: number, min: number, max: number) => {
  const parsed = finite(value);
  return Math.min(max, Math.max(min, parsed === null ? fallback : Math.trunc(parsed)));
};

const newestFirst = (left: Item, right: Item) =>
  right.created - left.created || (right.num ?? 0) - (left.num ?? 0);

const candidates = async (ctx: Ctx, { batch, status }: ListArgs) => {
  if (status === "undecided" || status === "draft") {
    return ctx.db
      .query("items")
      .withIndex("byDecided", (q) => q.eq("decided", false))
      .collect();
  }
  if (status) {
    const decisions = await ctx.db
      .query("decisions")
      .withIndex("byStatus", (q) => q.eq("status", status))
      .collect();
    const items = await Promise.all(decisions.map((decision) => itemDoc(ctx, decision.itemId)));
    return items.filter((item) => item !== null);
  }
  if (batch) {
    return ctx.db
      .query("items")
      .withIndex("byBatch", (q) => q.eq("batch", batch))
      .collect();
  }
  return ctx.db.query("items").withIndex("byCreated").order("desc").collect();
};

/** GET /api/agent/items, with optional ?batch=&status=&limit=&offset= */
export const listItems = async (ctx: Ctx, args: ListArgs, timeZone: string) => {
  const limit = clampInt(args.limit, 100, 1, 200);
  const offset = clampInt(args.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const found = await candidates(ctx, args);
  const rows = found
    .filter((item) => !args.batch || item.batch === args.batch)
    .toSorted(newestFirst)
    .slice(offset, offset + limit);
  const bundles = await Promise.all(rows.map((item) => bundleOf(ctx, item)));
  const items = bundles.map((bundle) => detail(bundle, timeZone));
  return { items, limit, offset, timeZone };
};

export const getItem = async (ctx: Ctx, id: string, timeZone: string) => {
  const bundle = await loadBundle(ctx, id);
  return bundle ? { item: detail(bundle, timeZone), timeZone } : fail("unknown item", 404);
};

export type AgentPatch = JsonRecord;

type ItemPatch = Partial<Omit<Item, "_creationTime" | "_id">>;

const fieldPatch = (
  body: AgentPatch,
  captionMax: number,
): { error: string } | { patch: ItemPatch; touched: boolean } => {
  const patch: ItemPatch = {};
  let touched = false;
  if (body.caption !== undefined) {
    const caption = String(body.caption ?? "");
    if (xLength(caption) > captionMax) {
      return { error: `caption is over ${captionMax} characters` };
    }
    patch.caption = caption.slice(0, 25_000);
    touched = true;
  }
  for (const [field, max] of [
    ["title", 300],
    ["numbers", 8000],
    ["source", 2000],
  ] as const) {
    if (body[field] !== undefined) {
      patch[field] = String(body[field] ?? "").slice(0, max);
      touched = true;
    }
  }
  if (body.alts !== undefined) {
    if (!Array.isArray(body.alts)) {
      return { error: "alts must be a list of strings" };
    }
    patch.alts = texts(body.alts)
      .filter((alt) => Boolean(alt.trim()))
      .map((alt) => alt.slice(0, 25_000))
      .slice(0, 12);
    touched = true;
  }
  if (body.quote !== undefined || body.quoteUrl !== undefined) {
    const quote = cleanQuote(body.quote === undefined ? body.quoteUrl : body.quote);
    if (quote && "error" in quote) {
      return quote;
    }
    patch.quote = quote;
    touched = true;
  }
  return { patch, touched };
};

/** Keep a queued/scheduled post's payload in sync when its caption, quote or title changes. */
const syncQueuedPost = async (
  ctx: MutationCtx,
  bundle: Bundle,
  body: AgentPatch,
  patch: ItemPatch,
) => {
  const { decision, request } = bundle;
  if (!request || request.kind !== "post" || !IN_FLIGHT.includes(request.status)) {
    return;
  }
  const payload = { ...request.payload };
  if (body.caption !== undefined) {
    payload.caption = patch.caption;
  }
  if (body.quote !== undefined || body.quoteUrl !== undefined) {
    if (patch.quote) {
      payload.quoteUrl = patch.quote.url;
    } else {
      delete payload.quoteUrl;
    }
  }
  if (body.title !== undefined) {
    payload.title = patch.title;
  }
  await ctx.db.patch(request._id, { payload, updatedAt: Date.now() });
  if (decision && body.caption !== undefined) {
    await ctx.db.patch(decision._id, {
      caption: String(patch.caption ?? ""),
      updatedAt: Date.now(),
    });
  }
};

/** Undo: cancel what the decision started and put the item back among the drafts. */
const undoDecision = async (ctx: MutationCtx, { decision, item, request }: Bundle) => {
  if (decision?.requestId && request && request.kind !== "edit") {
    const canceled = await cancelRequest(ctx, decision.requestId);
    if ("error" in canceled) {
      return canceled;
    }
  }
  if (request?.kind === "edit" && OPEN_AGENT.includes(request.status)) {
    await ctx.db.patch(request._id, {
      result: "undone by your agent",
      status: "canceled",
      updatedAt: Date.now(),
    });
  }
  const still = await decisionDoc(ctx, item.id);
  if (still) {
    await deleteDecision(ctx, still);
  }
  await clearRejection(ctx, item.id);
  await ctx.db.patch(item._id, { deferredAt: null, updatedAt: Date.now() });
  return null;
};

/** Skip: cancel a post still on its way, then record the pass. */
const passDecision = async (ctx: MutationCtx, { decision, item, request }: Bundle) => {
  if (decision?.requestId && IN_FLIGHT.includes(request?.status ?? "")) {
    const canceled = await cancelRequest(ctx, decision.requestId);
    if ("error" in canceled) {
      return canceled;
    }
  }
  const fresh = await itemDoc(ctx, item.id);
  if (fresh) {
    await setDecision(ctx, fresh, { status: "pass" });
  }
  return null;
};

const applyDecision = (ctx: MutationCtx, bundle: Bundle, value: Json | undefined) => {
  if (value === null || value === "undo" || value === "draft") {
    return undoDecision(ctx, bundle);
  }
  if (value === "pass" || value === "skip") {
    return passDecision(ctx, bundle);
  }
  return Promise.resolve(fail("decision must be 'pass', 'undo', or null"));
};

/** PATCH /api/agent/items/[id]: partial update of draft fields, quote, schedule, or decision. */
export const patchItem = async (ctx: MutationCtx, id: string, body: AgentPatch, cfg: Cfg) => {
  const bundle = await loadBundle(ctx, id);
  if (!bundle) {
    return fail("unknown item", 404);
  }
  const fields = fieldPatch(body, cfg.captionMax);
  if ("error" in fields) {
    return fail(fields.error);
  }
  if (fields.touched) {
    await ctx.db.patch(bundle.item._id, { ...fields.patch, updatedAt: Date.now() });
    await syncQueuedPost(ctx, bundle, body, fields.patch);
  }
  const scheduleRaw = body.scheduled_at === undefined ? body.scheduleAt : body.scheduled_at;
  if (scheduleRaw !== undefined) {
    const { request } = bundle;
    if (Number.isNaN(new Date(String(scheduleRaw ?? "")).getTime())) {
      return fail("bad schedule time");
    }
    if (!request || !IN_FLIGHT.includes(request.status) || !isPostKind(request.kind)) {
      return fail("item has no queued/scheduled post to reschedule", 409);
    }
    if (request.status !== "queued") {
      return fail("already started — cannot reschedule", 409);
    }
    const moved = await reschedule(ctx, request, scheduleRaw);
    if ("error" in moved) {
      return moved;
    }
  }
  if (body.decision !== undefined) {
    const failed = await applyDecision(ctx, bundle, body.decision);
    if (failed) {
      return failed;
    }
  }
  if (!fields.touched && scheduleRaw === undefined && body.decision === undefined) {
    return fail("no fields to update");
  }
  const next = await loadBundle(ctx, id);
  return {
    item: next ? detail(next, cfg.timeZone) : null,
    ok: true as const,
    timeZone: cfg.timeZone,
  };
};

/** DELETE /api/agent/items/[id]: remove a draft (or skipped) item; refuses posted and in-flight posts. */
export const deleteItem = async (ctx: MutationCtx, id: string) => {
  const bundle = await loadBundle(ctx, id);
  if (!bundle) {
    return fail("unknown item", 404);
  }
  const { decision, request } = bundle;
  const status = decision?.status;
  if (status && status !== "pass" && status !== "edit") {
    if (request && IN_FLIGHT.includes(request.status)) {
      return fail("cancel the queued post first (or set decision to undo)", 409);
    }
    if (["posted", "posting", "queued", "scheduled", "failed"].includes(status)) {
      return fail(`cannot delete item with status ${status}`, 409);
    }
  }
  const edits = await ctx.db
    .query("requests")
    .withIndex("byItem", (q) => q.eq("itemId", id))
    .collect();
  const openEdits = edits.filter((row) => row.kind === "edit" && OPEN_AGENT.includes(row.status));
  await Promise.all(
    openEdits.map((row) =>
      ctx.db.patch(row._id, { result: "item deleted", status: "canceled", updatedAt: Date.now() }),
    ),
  );
  // Drop it from any draft thread that uses it
  const drafts = await ctx.db
    .query("threads")
    .withIndex("byStatus", (q) => q.eq("status", "draft"))
    .collect();
  const using = drafts.filter((thread) => thread.parts.some((part) => part.itemId === id));
  await Promise.all(
    using.map((thread) =>
      ctx.db.patch(thread._id, {
        parts: thread.parts.filter((part) => part.itemId !== id),
        updatedAt: Date.now(),
      }),
    ),
  );
  if (decision) {
    await ctx.db.delete(decision._id);
  }
  await clearRejection(ctx, id);
  await ctx.db.delete(bundle.item._id);
  return { deleted: id, ok: true as const };
};

/** GET /api/agent/queue: queued/scheduled posts in time order with local slot times. */
/** One queued post or thread with its decision and item, as the agent's queue lists it. */
const queueEntry = async (ctx: Ctx, row: Req, timeZone: string) => {
  const [decision, item] = await Promise.all([
    ctx.db
      .query("decisions")
      .withIndex("byRequest", (q) => q.eq("requestId", row.id))
      .first(),
    row.itemId ? itemDoc(ctx, row.itemId) : null,
  ]);
  const payload = record(row.payload);
  const caption = isText(payload.caption) ? payload.caption : decision?.caption;
  return {
    attempts: row.attempts,
    caption: caption || null,
    createdAt: iso(row.createdAt),
    decisionStatus: decision?.status ?? null,
    itemId: row.itemId ?? null,
    kind: row.kind,
    num: item?.num ?? null,
    quoteUrl: isText(payload.quoteUrl) ? payload.quoteUrl : null,
    requestId: row.id,
    result: row.result ?? null,
    runAt: iso(row.runAt),
    runAtLocal: localSlot(row.runAt, timeZone),
    scheduleMode: row.scheduleMode ?? null,
    status: row.status,
    thumb: mediaPath(item?.thumb) ?? mediaPath(item?.media),
    title: item?.title ?? (isText(payload.title) ? payload.title : null),
    updatedAt: iso(row.updatedAt),
    xTweetId: row.xTweetId ?? null,
  };
};

export const queue = async (ctx: Ctx, timeZone: string) => {
  const batches = await Promise.all(
    IN_FLIGHT.map((status) =>
      ctx.db
        .query("requests")
        .withIndex("byStatus", (q) => q.eq("status", status))
        .collect(),
    ),
  );
  const rows = batches
    .flat()
    .filter((row) => isPostKind(row.kind))
    .toSorted(
      (left, right) => (left.runAt ?? 0) - (right.runAt ?? 0) || left.createdAt - right.createdAt,
    );
  const out = await Promise.all(rows.map((row) => queueEntry(ctx, row, timeZone)));
  return { queue: out, timeZone };
};
