// The agent webhook outbox. Every owner interaction the agent should hear about right away writes one
// webhookDeliveries row in the same mutation and schedules the signed delivery action, so an event is recorded even if
// the delivery fails, and the delivery is retried with backoff (see convex/webhooks.ts).
import type { JsonRecord } from "../../src/lib/json";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Item } from "./db";

export type AgentEvent =
  | "decision_undone"
  | "piece_approved"
  | "piece_posted"
  | "piece_rejected"
  | "regeneration_requested";

export interface EventFields {
  note?: string | null;
  reason?: string | null;
  requestId?: string | null;
  runAt?: string | null;
  status?: string | null;
  url?: string | null;
}

interface Piece {
  num: number | null;
  pieceId: string;
  slug: string;
  title: string;
}

export const pieceOf = (item: Pick<Item, "id" | "num" | "title">): Piece => ({
  num: item.num ?? null,
  pieceId: item.id,
  slug: item.id,
  title: item.title,
});

export const threadPiece = (thread: { id: string; title?: string | null }): Piece => ({
  num: null,
  pieceId: `thread:${thread.id}`,
  slug: thread.id,
  title: thread.title ?? "Thread",
});

export const emit = async (
  ctx: MutationCtx,
  event: AgentEvent,
  piece: Piece,
  fields: EventFields,
  appUrl: string,
) => {
  const now = Date.now();
  const payload: JsonRecord = {
    appUrl,
    event,
    ...piece,
    timestamp: new Date(now).toISOString(),
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== null && value !== "") {
      payload[key] = value;
    }
  }
  const id = await ctx.db.insert("webhookDeliveries", {
    attempts: 0,
    createdAt: now,
    event,
    nextAttemptAt: now,
    payload,
    requestId: fields.requestId ?? null,
    status: "pending",
    updatedAt: now,
  });
  await ctx.scheduler.runAfter(0, internal.webhooks.deliver, { id });
  return id;
};
