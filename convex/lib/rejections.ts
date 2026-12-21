// Rejection reasons: optional feedback when the owner skips a draft. The agent reads `open` ones and settles them once
// it has absorbed them. Same contract as PR #5 on Postgres: one row per item, a new reason (or a re-skip) reopens it.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  decisionDoc,
  filled,
  itemDoc,
  itemsById,
  newId,
  now,
  rejectionForItem,
  rejectionOut,
} from "./db";
import type { Rejection } from "./db";
import type { Cfg } from "./config";
import { emit, pieceOf } from "./events";
import { read, write } from "./effect/services";
import { refuse } from "./errors";
import { finiteOf, isJsonList, Loose, LooseStruct, Text, textOf } from "./json";
import type { Json } from "./json";

const REASON_MAX = 4000;
const NOTE_MAX = 4000;

export const clearRejection = Effect.fn("Rejections.clear")(function* (itemId: string) {
  const row = yield* rejectionForItem(itemId);
  if (row !== null) {
    yield* write((ctx) => ctx.db.delete(row._id));
  }
});

/** Upsert an open reason; re-skip after undo (or editing later) reopens it and clears any earlier settlement. */
export const upsertReason = Effect.fn("Rejections.upsert")(function* (
  itemId: string,
  reason: string,
) {
  const at = yield* now;
  const existing = yield* rejectionForItem(itemId);
  const fields = {
    reason,
    settledAt: null,
    settlementNote: null,
    status: "open" as const,
    updatedAt: at,
  };
  if (existing === null) {
    const id = yield* newId;
    yield* write((ctx) =>
      ctx.db.insert("rejectionReasons", { ...fields, createdAt: at, id, itemId }),
    );
  } else {
    yield* write((ctx) => ctx.db.patch(existing._id, fields));
  }
  const row = yield* rejectionForItem(itemId);
  return row === null ? null : rejectionOut(row);
});

export const cleanReason = (value: Json | undefined) => textOf(value).trim().slice(0, REASON_MAX);

/** POST /api/rejection: `{ itemId, reason }`. */
export const SaveBody = LooseStruct({ itemId: Text(), reason: Loose });

/** Owner: create or update the reason on an item that is skipped (a plain 'pass' with no request). */
export const saveRejection = Effect.fn("Rejections.save")(function* (body: typeof SaveBody.Type) {
  const itemId = body.itemId.trim();
  const reason = cleanReason(body.reason);
  if (itemId === "") {
    return yield* refuse("itemId required");
  }
  if (reason === "") {
    return yield* refuse("reason required");
  }
  const item = yield* itemDoc(itemId);
  if (item === null) {
    return yield* refuse("unknown item", 404);
  }
  const decision = yield* decisionDoc(itemId);
  if (decision?.status !== "pass" || filled(decision.requestId)) {
    return yield* refuse("item is not skipped", 409);
  }
  return { item, rejection: yield* upsertReason(itemId, reason) };
});

/** Saves the reason and tells the agent (the skip itself was already announced; this carries its reason). */
export const saveAndAnnounce = Effect.fn("Rejections.saveAndAnnounce")(function* (
  body: typeof SaveBody.Type,
  cfg: Cfg,
) {
  const { item, rejection } = yield* saveRejection(body);
  yield* emit(
    "piece_rejected",
    pieceOf(item),
    { reason: rejection?.reason, status: "open" },
    cfg.appUrl,
  );
  return { ok: true as const, rejection };
});

export interface ListArgs {
  readonly limit?: string | null;
  readonly offset?: string | null;
  readonly status?: string | null;
}

/** A whole number from the query string, clamped; `fallback` when missing or not a number. */
export const clampInt = (
  value: string | null | undefined,
  fallback: number,
  min: number,
  max: number,
) => {
  const parsed = finiteOf(value);
  return Math.min(max, Math.max(min, parsed === null ? fallback : Math.trunc(parsed)));
};

const FILTERS = ["open", "settled", "all"] as const;
const isFilter = Schema.is(Schema.Literals(FILTERS));

/** GET /api/agent/rejections?status=open|settled|all (default open), newest first, with the item's context. */
export const listRejections = Effect.fn("Rejections.list")(function* (args: ListArgs) {
  const filter = (filled(args.status) ? args.status : "open").toLowerCase();
  if (!isFilter(filter)) {
    return yield* refuse("status must be 'open', 'settled', or 'all'");
  }
  const limit = clampInt(args.limit, 100, 1, 200);
  const offset = clampInt(args.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = yield* read((ctx) =>
    filter === "all"
      ? ctx.db
          .query("rejectionReasons")
          .withIndex("byCreated")
          .order("desc")
          .take(offset + limit)
      : ctx.db
          .query("rejectionReasons")
          .withIndex("byStatus", (q) => q.eq("status", filter))
          .order("desc")
          .take(offset + limit),
  );
  const page = rows.slice(offset);
  const items = yield* itemsById(page.map((row) => row.itemId));
  const rejections = page.flatMap((row) => {
    const item = items.get(row.itemId);
    return item === undefined
      ? []
      : [
          {
            ...rejectionOut(row),
            alts: item.alts,
            batch: item.batch ?? null,
            caption: item.caption,
            kind: item.kind,
            num: item.num ?? null,
            numbers: item.numbers,
            quote: item.quote ?? null,
            source: item.source,
            title: item.title,
          },
        ];
  });
  return { filter, limit, offset, rejections };
});

/** POST /api/agent/rejections/settle: `{ ids, note? }`. */
export const SettleBody = LooseStruct({ ids: Loose, note: Loose });

const rejectionById = (id: string) =>
  read((ctx) =>
    ctx.db
      .query("rejectionReasons")
      .withIndex("byId", (q) => q.eq("id", id))
      .unique(),
  );

/** The note to store with a settlement: trimmed, or null when none was given. */
const settlementNote = (value: Json | undefined) => {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const note = textOf(value).trim().slice(0, NOTE_MAX);
  return note === "" ? null : note;
};

/** POST /api/agent/rejections/settle {ids, note?}: each id may be a rejection id or an item id. */
export const settleRejections = Effect.fn("Rejections.settle")(function* (
  body: typeof SettleBody.Type,
) {
  const list = body.ids;
  if (!isJsonList(list) || list.length === 0) {
    return yield* refuse("ids must be a non-empty list");
  }
  if (list.length > 200) {
    return yield* refuse("200 ids per call at most");
  }
  const ids = [...new Set(list.map((id) => textOf(id).trim()).filter(filled))];
  if (ids.length === 0) {
    return yield* refuse("ids must be a non-empty list");
  }
  const note = settlementNote(body.note);
  const matches = yield* Effect.forEach(
    ids,
    (id) => Effect.all([rejectionById(id), rejectionForItem(id)]),
    { concurrency: "unbounded" },
  );
  const targets = new Map<string, Rejection>();
  for (const row of matches.flat()) {
    if (row !== null) {
      targets.set(row.id, row);
    }
  }
  if (targets.size === 0) {
    return yield* refuse("no matching rejection reasons", 404);
  }
  const at = yield* now;
  const open = [...targets.values()].filter((row) => row.status === "open");
  yield* Effect.forEach(
    open,
    (row) =>
      write((ctx) =>
        ctx.db.patch(row._id, {
          settledAt: at,
          settlementNote: note,
          status: "settled",
          updatedAt: at,
        }),
      ),
    { discard: true },
  );
  const fresh = yield* Effect.forEach([...targets.values()], (row) =>
    read((ctx) => ctx.db.get(row._id)),
  );
  const rejections = fresh.filter((row) => row !== null).map((row) => rejectionOut(row));
  return {
    alreadySettled: targets.size - open.length,
    ok: true as const,
    rejections,
    settled: open.length,
  };
});
