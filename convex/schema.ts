// Convex data model. Same tables and meanings as the old Postgres schema (items, decisions, requests, threads, kv,
// media, x_posts, push_subscriptions, rejection_reasons), plus webhookDeliveries for the signed agent webhooks.
// Times are milliseconds since the epoch. String ids (`id`, `itemId`, `requestId`) stay the app's own ids, so the agent
// API, the CLI and the analytics ledger keep working unchanged. Convex's own `_id` is never exposed.
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const nullable = <T extends Parameters<typeof v.optional>[0]>(value: T) =>
  v.optional(v.union(v.null(), value));

export const quoteValidator = v.object({
  handle: v.string(),
  name: v.string(),
  text: v.string(),
  url: v.string(),
});

export const threadPartValidator = v.object({
  itemId: v.union(v.null(), v.string()),
  media: nullable(v.object({ at: v.string(), id: v.string() })),
  text: v.string(),
  tweetId: nullable(v.string()),
  url: nullable(v.string()),
});

export default defineSchema({
  decisions: defineTable({
    caption: nullable(v.string()),
    error: nullable(v.string()),
    itemId: v.string(),
    note: nullable(v.string()),
    requestId: nullable(v.string()),
    scheduleAt: nullable(v.number()),
    // pass | edit | queued | scheduled | posting | posted | failed | awaiting_owner
    status: v.string(),
    tweetUrl: nullable(v.string()),
    updatedAt: v.number(),
    version: nullable(v.number()),
    xTweetId: nullable(v.string()),
  })
    .index("byItem", ["itemId"])
    .index("byRequest", ["requestId"])
    .index("byStatus", ["status", "updatedAt"]),

  items: defineTable({
    alts: v.array(v.string()),
    aspect: nullable(v.number()),
    batch: nullable(v.string()),
    caption: v.string(),
    created: v.number(),
    // Mirrors "has a decisions row", so the feed reads only undecided items instead of scanning every draft.
    decided: v.boolean(),
    deferredAt: nullable(v.number()),
    edited: v.boolean(),
    id: v.string(),
    // 'video' | 'still' | 'text'
    kind: v.string(),
    // Blob pathname, see the media table
    media: nullable(v.string()),
    num: nullable(v.number()),
    numbers: v.string(),
    quote: nullable(quoteValidator),
    restoredAt: nullable(v.number()),
    // What a regeneration kept vs changed (phone "Updated" summary). Absent on drafts that never landed a plan.
    revision: nullable(
      v.object({
        changed: v.array(v.string()),
        changedAlts: v.array(v.number()),
        kept: v.array(v.string()),
      }),
    ),
    source: v.string(),
    threadId: nullable(v.string()),
    thumb: nullable(v.string()),
    title: v.string(),
    updatedAt: nullable(v.number()),
    version: v.number(),
  })
    .index("byId", ["id"])
    .index("byDecided", ["decided"])
    .index("byNum", ["num"])
    .index("byBatch", ["batch"])
    .index("byCreated", ["created"])
    .index("byThread", ["threadId"]),

  kv: defineTable({
    at: nullable(v.number()),
    k: v.string(),
    v: v.any(),
  }).index("byK", ["k"]),

  // Every object stored in Vercel Blob that items or requests point at.
  media: defineTable({
    contentType: v.string(),
    createdAt: v.number(),
    // Blob content etag (same bytes ⇒ same etag across keys). Absent on rows committed before this field shipped.
    etag: nullable(v.string()),
    // Blob pathname, e.g. m/012-idea-1734700000.mp4
    key: v.string(),
    size: nullable(v.number()),
    url: v.string(),
  }).index("byKey", ["key"]),

  pushSubscriptions: defineTable({
    auth: v.string(),
    createdAt: v.number(),
    endpoint: v.string(),
    p256dh: v.string(),
    updatedAt: v.number(),
    userAgent: nullable(v.string()),
  }).index("byEndpoint", ["endpoint"]),

  // Optional feedback when the owner skips a draft. One row per item; a re-skip after undo reopens it as 'open'.
  rejectionReasons: defineTable({
    createdAt: v.number(),
    id: v.string(),
    itemId: v.string(),
    reason: v.string(),
    settledAt: nullable(v.number()),
    settlementNote: nullable(v.string()),
    status: v.union(v.literal("open"), v.literal("settled")),
    updatedAt: v.number(),
  })
    .index("byId", ["id"])
    .index("byItem", ["itemId"])
    .index("byStatus", ["status", "createdAt"])
    .index("byCreated", ["createdAt"]),

  requests: defineTable({
    attempts: v.number(),
    claimedAt: nullable(v.number()),
    createdAt: v.number(),
    // The scheduled `handoff.send` that publishes this post at runAt; replaced whenever the post moves.
    handoffJob: nullable(v.id("_scheduled_functions")),
    id: v.string(),
    idempotencyKey: nullable(v.string()),
    itemId: nullable(v.string()),
    // post | thread | edit | batch
    kind: v.string(),
    lockToken: nullable(v.string()),
    payload: v.any(),
    postedAt: nullable(v.number()),
    result: nullable(v.string()),
    runAt: nullable(v.number()),
    scheduleMode: nullable(v.union(v.literal("now"), v.literal("auto"), v.literal("at"))),
    // queued | claimed | sent | working | posting | posted | done | failed | canceled | awaiting_owner
    status: v.string(),
    updatedAt: v.number(),
    xMediaIds: nullable(v.array(v.string())),
    xTweetId: nullable(v.string()),
  })
    .index("byId", ["id"])
    .index("byStatus", ["status", "runAt"])
    .index("byStatusPosted", ["status", "postedAt"])
    .index("byIdempotency", ["idempotencyKey"])
    .index("byItem", ["itemId"])
    .index("byCreated", ["createdAt"]),

  threads: defineTable({
    batch: nullable(v.string()),
    createdAt: v.number(),
    deferredAt: nullable(v.number()),
    id: v.string(),
    parts: v.array(threadPartValidator),
    requestId: nullable(v.string()),
    // draft | queued | posting | posted | failed | skipped | split
    status: v.string(),
    title: nullable(v.string()),
    updatedAt: v.number(),
    url: nullable(v.string()),
    version: v.number(),
  })
    .index("byId", ["id"])
    .index("byStatus", ["status"])
    .index("byRequest", ["requestId"]),

  // One row per signed agent webhook (regeneration_requested, piece_rejected, piece_approved, ...). The row is the
  // outbox: it is written in the same mutation as the interaction, so an event is never lost, and the delivery action
  // records every attempt, the last error and when it will try again.
  webhookDeliveries: defineTable({
    attempts: v.number(),
    createdAt: v.number(),
    deliveredAt: nullable(v.number()),
    event: v.string(),
    lastError: nullable(v.string()),
    nextAttemptAt: nullable(v.number()),
    payload: v.any(),
    requestId: nullable(v.string()),
    responseStatus: nullable(v.number()),
    // pending | delivered | failed | skipped
    status: v.string(),
    updatedAt: v.number(),
  })
    .index("byStatus", ["status", "nextAttemptAt"])
    .index("byCreated", ["createdAt"])
    .index("byRequest", ["requestId"]),

  // One row per post sent (or about to be sent) to X. Written in the same mutation that re-checks the request is still
  // live, right before the API call. (requestId, partIndex) is unique, so a retry, a cron overlap or a resumed thread
  // can never send the same part twice. captionHash blocks the same caption going out again for 14 days.
  xPosts: defineTable({
    captionHash: v.string(),
    createdAt: v.number(),
    dry: v.boolean(),
    error: nullable(v.string()),
    id: v.string(),
    num: nullable(v.number()),
    partIndex: v.number(),
    requestId: v.string(),
    // pending | posted | unknown
    status: v.string(),
    tweetId: nullable(v.string()),
    updatedAt: v.number(),
    url: nullable(v.string()),
  })
    .index("byRequestPart", ["requestId", "partIndex"])
    .index("byCaption", ["captionHash", "createdAt"])
    .index("byCreated", ["createdAt"]),
});
