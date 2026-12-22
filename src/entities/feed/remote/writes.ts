"use client";
// The owner's writes on the feed: decisions, Later, Restore, rejection reasons, threads, requests and batches. Each is
// a Convex `owner` mutation called with the owner token; swipe decisions update the live feed optimistically. A write
// that queued a post the server should publish now (a "Post now" after its undo hold, a retry) is followed
// by POST /api/follow-up. Every operation resolves with an Outcome; none throws.
import { useMutation } from "convex/react";
import type { FunctionArgs } from "convex/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useMemo } from "react";
import { api } from "@convex/_generated/api";
import { useOwnerWrite } from "@/integrations/convex";
import type { Refusal } from "@/integrations/convex";
import { postJson, runOutcome } from "@/integrations/effect";
import type { JsonBody } from "@/integrations/effect";
import { toReply } from "../model/replies";
import type { ReplyFields, WriteReply } from "../model/replies";
import type { FeedWrites, RequestAction, Write } from "../model/writes";
import { moveCardToBack, removeCard } from "./optimistic";

const Ok = Schema.Struct({});

/** The after-response work a write asks for, or null when there is none. */
const followUpOf = (reply: WriteReply): JsonBody | null => {
  if (reply.requestId === null) {
    return null;
  }
  // Only "Post now" gets the fast path: Convex hands every relay and publish to the server itself, and a relay is not
  // safe to send twice, while publishing claims its request.
  if (reply.when !== "now" || reply.duplicate) {
    return null;
  }
  return { publish: true, requestId: reply.requestId, runAt: reply.runAt };
};

/** Start the follow-up; the cron is the backstop, so a failure here only delays the work. */
const followUp = (body: JsonBody | null) => {
  if (body !== null) {
    void runOutcome(postJson("/api/follow-up", body, Ok));
  }
};

/** The fields of a mutation body (`v.any()`) the optimistic updates read. */
const BodySchema = Schema.Struct({
  action: Schema.optional(Schema.String),
  id: Schema.optional(Schema.String),
  undo: Schema.optional(Schema.Boolean),
});
const decodeBody = Schema.decodeUnknownOption(BodySchema);

interface BodyFields {
  readonly action: string;
  readonly id: string;
  readonly undo: boolean;
}

/** Every owner mutation with a body takes `{ body, token }` (decide, defer, threadAction). */
type BodyArgs = FunctionArgs<typeof api.owner.decide>;

const bodyOf = (args: BodyArgs): BodyFields =>
  Option.match(decodeBody(args.body), {
    onNone: () => ({ action: "", id: "", undo: false }),
    onSome: (fields) => ({
      action: fields.action ?? "",
      id: fields.id ?? "",
      undo: fields.undo ?? false,
    }),
  });

const SWIPE_DECISIONS = new Set(["edit", "pass", "post"]);

export const useFeedWrites = (): FeedWrites => {
  const ownerWrite = useOwnerWrite();
  const decide = useMutation(api.owner.decide);
  const defer = useMutation(api.owner.defer);
  const restore = useMutation(api.owner.restore);
  const saveRejection = useMutation(api.owner.saveRejection);
  const reorder = useMutation(api.owner.reorder);
  const requestAction = useMutation(api.owner.requestAction);
  const threadAction = useMutation(api.owner.threadAction);
  const batch = useMutation(api.owner.batch);

  return useMemo(() => {
    const decideNow = decide.withOptimisticUpdate((store, args) => {
      const body = bodyOf(args);
      if (SWIPE_DECISIONS.has(body.action)) {
        removeCard(store, body.id);
      }
    });
    const deferNow = defer.withOptimisticUpdate((store, args) => {
      const body = bodyOf(args);
      if (!body.undo) {
        moveCardToBack(store, body.id);
      }
    });
    const threadNow = threadAction.withOptimisticUpdate((store, args) => {
      const { action, id, undo } = bodyOf(args);
      if (action === "skip" || action === "post") {
        removeCard(store, `thread:${id}`);
      } else if (action === "defer" && !undo) {
        moveCardToBack(store, `thread:${id}`);
      }
    });

    /** Run a mutation with the owner token (renewed and retried once if refused) and read its answer. */
    const call = <T extends ReplyFields>(
      mutate: (token: string) => Promise<Refusal | T>,
      after: (reply: WriteReply) => JsonBody | null = followUpOf,
    ): Write =>
      runOutcome(
        ownerWrite(mutate).pipe(
          Effect.map(toReply),
          Effect.tap((reply) =>
            Effect.sync(() => {
              followUp(after(reply));
            }),
          ),
        ),
      );

    const onDecide = (body: Schema.JsonObject) => call((token) => decideNow({ body, token }));
    const onThread = (body: Schema.JsonObject) => call((token) => threadNow({ body, token }));
    const onDefer = (body: Schema.JsonObject) => call((token) => deferNow({ body, token }));
    const onRequest = (action: RequestAction, id: string, scheduleAt?: string) =>
      call(
        (token) =>
          requestAction(
            scheduleAt === undefined ? { action, id, token } : { action, id, scheduleAt, token },
          ),
        // Drop-quote and a real retry publish right away; a quote hand-off does not.
        (reply) =>
          action === "drop_quote" || (action === "retry" && !reply.handedOff)
            ? { publish: true, requestId: id, runAt: null }
            : followUpOf(reply),
      );

    return {
      batch: ({ count, images, text }) =>
        call((token) => batch({ count, images: [...images], text, token })),
      cancelRegen: (card) =>
        card.thread && card.regen !== null
          ? onRequest("cancel", card.regen.requestId)
          : onDecide({ action: "undo", id: card.id }),
      later: (card) =>
        card.thread ? onThread({ action: "defer", id: card.threadId }) : onDefer({ id: card.id }),
      makeThread: (itemIds) =>
        onThread({ action: "make", itemId: itemIds[0] ?? null, itemIds: [...itemIds] }),
      post: ({ caption, card, key, quoteUrl, scheduleAt, when }) =>
        onDecide({ action: "post", caption, id: card.id, key, quoteUrl, scheduleAt, when }),
      postThread: ({ parts, scheduleAt, threadId, title, when }) =>
        onThread({
          action: "post",
          id: threadId,
          parts: parts.map((part) => ({ itemId: part.itemId, text: part.text })),
          scheduleAt,
          title,
          when,
        }),
      regenerate: (card, note, images) =>
        card.thread
          ? onThread({ action: "edit", id: card.threadId, images: [...images], note })
          : onDecide({ action: "edit", id: card.id, images: [...images], note }),
      reorder: (ids) => call((token) => reorder({ ids: [...ids], token })),
      requestAction: onRequest,
      restore: (itemId) => call((token) => restore({ id: itemId, token })),
      saveReason: (itemId, reason) =>
        call((token) => saveRejection({ body: { itemId, reason }, token })),
      saveThread: (threadId, parts, title) =>
        onThread({
          action: "save",
          id: threadId,
          parts: parts.map((part) => ({ itemId: part.itemId, text: part.text })),
          title,
        }),
      skip: (card) =>
        card.thread
          ? onThread({ action: "skip", id: card.threadId })
          : onDecide({ action: "pass", id: card.id }),
      splitThread: (threadId) => onThread({ action: "split", id: threadId }),
      undo: (itemId) => onDecide({ action: "undo", id: itemId }),
      undoLater: (card, previous) =>
        card.thread
          ? onThread({ action: "defer", id: card.threadId, prev: previous, undo: true })
          : onDefer({ id: card.id, prev: previous, undo: true }),
      undoSkip: (card) =>
        card.thread
          ? onThread({ action: "undoskip", id: card.threadId })
          : onDecide({ action: "undo", id: card.id }),
      undoThreadPost: (threadId) => onThread({ action: "undopost", id: threadId }),
    };
  }, [
    batch,
    decide,
    defer,
    ownerWrite,
    reorder,
    requestAction,
    restore,
    saveRejection,
    threadAction,
  ]);
};
