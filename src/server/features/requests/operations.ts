// Requests as the routes use them: the Activity sheet, "make more drafts", and the agent's side of edit and batch
// requests. The rules live in convex/lib/requests.ts; posts and threads are published by the server (publish/).
import { api } from "@convex/_generated/api";
import type { Json } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import { accepted, ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { JsonBody } from "../../platform/http/request";

/** An owner action on a request: cancel (Undo), retry, or reschedule (`scheduleAt`). */
export interface RequestAsk {
  readonly action: string;
  readonly id: string;
  readonly scheduleAt?: Json;
}

export const requestAction = Effect.fn("Requests.action")(function* (ask: RequestAsk) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  const args = { action: ask.action, cfg: convexCfg(settings), id: ask.id };
  return yield* accepted(
    yield* backend.mutation(
      api.requests.action,
      ask.scheduleAt === undefined ? args : { ...args, scheduleAt: ask.scheduleAt },
    ),
  );
});

/** The Activity sheet's rows. */
export const activity = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  return yield* backend.query(api.requests.activity, {});
});

/** Swaps the waiting times of scheduled posts into the given order. */
export const reorder = Effect.fn("Requests.reorder")(function* (ids: Json | undefined) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.requests.reorder, { ids: ids ?? null }));
});

/** "Make more drafts": a batch request for the agent (count 1..40, default 10; text up to 4000 characters). */
export const newBatch = Effect.fn("Requests.batch")(function* (ask: {
  readonly count: number;
  readonly images: Json | undefined;
  readonly text: string;
}) {
  const backend = yield* ConvexBackend;
  return yield* backend.mutation(api.requests.batch, {
    count: ask.count,
    images: ask.images ?? null,
    text: ask.text,
  });
});

// ---- the agent's side of edit and batch requests ----

/** Edit and batch requests from the phone, oldest first. */
export const pending = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* backend.query(api.requests.pending, { appUrl: settings.appUrl });
});

export const claim = Effect.fn("Requests.claim")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* backend.mutation(api.requests.claim, { id });
});

/** Ack an edit or batch request: {id, status: working|sent|done|failed|queued, result?} */
export const report = Effect.fn("Requests.report")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.requests.report, { body }));
});

/** Agent cancel: same rules as the owner's Undo. */
export const cancel = Effect.fn("Requests.cancel")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.requests.cancel, { id }));
});

export const requestStatus = Effect.fn("Requests.status")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.query(api.requests.get, { id }));
});

/** What went out to X, keyed like the old posted-ledger.json. */
export const ledger = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  return yield* backend.query(api.requests.ledger, {});
});
