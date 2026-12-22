// The agent webhook outbox. Every owner interaction the agent should hear about right away writes one
// webhookDeliveries row in the same mutation and schedules the signed delivery action, so an event is recorded even if
// the delivery fails, and the delivery is retried with backoff (see convex/webhooks.ts).
import * as Effect from "effect/Effect";
import { internal } from "../_generated/api";
import { now } from "./db";
import type { Item, Thread } from "./db";
import type { Id } from "../_generated/dataModel";
import { write } from "./effect/services";
import type { Writer } from "./effect/services";
import type { JsonObject } from "./json";

export type AgentEvent =
  | "decision_undone"
  | "piece_approved"
  | "piece_posted"
  | "piece_rejected"
  | "quote_ready"
  | "regeneration_requested";

export interface EventFields {
  readonly note?: string | null;
  readonly reason?: string | null;
  readonly requestId?: string | null;
  readonly runAt?: string | null;
  readonly status?: string | null;
  readonly url?: string | null;
}

export interface Piece {
  readonly num: number | null;
  readonly pieceId: string;
  readonly slug: string;
  readonly title: string;
}

export const pieceOf = (item: Pick<Item, "id" | "num" | "title">): Piece => ({
  num: item.num ?? null,
  pieceId: item.id,
  slug: item.id,
  title: item.title,
});

export const threadPiece = (thread: Pick<Thread, "id" | "title">): Piece => ({
  num: null,
  pieceId: `thread:${thread.id}`,
  slug: thread.id,
  title: thread.title ?? "Thread",
});

/** The optional fields that carry a value (null, undefined and "" are left out of the payload). */
const FIELD_KEYS = ["note", "reason", "requestId", "runAt", "status", "url"] as const;
const presentFields = (fields: EventFields) => {
  const out: Record<string, string> = {};
  for (const key of FIELD_KEYS) {
    const value = fields[key];
    if (value !== undefined && value !== null && value !== "") {
      out[key] = value;
    }
  }
  return out;
};

/**
 * Schedules the delivery action for one outbox row. The explicit type keeps the generated `internal` reference out of
 * the inferred types of the mutations that emit (they are part of `internal`'s own type).
 */
export const scheduleDelivery = (
  id: Id<"webhookDeliveries">,
  delayMs = 0,
): Effect.Effect<void, never, Writer> =>
  Effect.asVoid(write((ctx) => ctx.scheduler.runAfter(delayMs, internal.webhooks.deliver, { id })));

/** Records the event in the outbox and schedules its delivery, inside the caller's mutation. */
export const emit = Effect.fn("Events.emit")(function* (
  event: AgentEvent,
  piece: Piece,
  fields: EventFields,
  appUrl: string,
) {
  const at = yield* now;
  const payload: JsonObject = {
    appUrl,
    event,
    ...piece,
    timestamp: new Date(at).toISOString(),
    ...presentFields(fields),
  };
  const id = yield* write((ctx) =>
    ctx.db.insert("webhookDeliveries", {
      attempts: 0,
      createdAt: at,
      event,
      nextAttemptAt: at,
      payload,
      requestId: fields.requestId ?? null,
      status: "pending",
      updatedAt: at,
    }),
  );
  yield* scheduleDelivery(id);
  return id;
});
