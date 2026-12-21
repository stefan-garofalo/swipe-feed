// Postgres schema. Ported from the D1 migrations (site/drizzle/0000_init.sql .. 0003_threads.sql):
// items, decisions, requests, kv and threads keep their columns and meanings. Times are timestamptz, JSON is jsonb.
// New: posting metadata on requests (idempotency key, claim lock, X ids), a media index for Vercel Blob, and x_posts,
// the ledger that guarantees nothing is sent to X twice.
import { sql } from 'drizzle-orm';
import { bigint, boolean, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export type Quote = { url: string; handle: string; name: string; text: string };

export const items = pgTable('items', {
  id: text('id').primaryKey(),
  num: integer('num'),
  batch: text('batch'),
  title: text('title').notNull().default(''),
  caption: text('caption').notNull().default(''),
  alts: jsonb('alts').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  numbers: text('numbers').notNull().default(''),
  source: text('source').notNull().default(''),
  kind: text('kind').notNull().default('still'), // 'video' | 'still' | 'text'
  aspect: doublePrecision('aspect'),
  media: text('media'), // Blob pathname, see the media table
  thumb: text('thumb'),
  version: integer('version').notNull().default(0),
  edited: boolean('edited').notNull().default(false),
  quote: jsonb('quote').$type<Quote | null>(), // was kv 'quote:<id>' on D1
  created: ts('created'),
  updatedAt: ts('updated_at'),
  deferredAt: ts('deferred_at'),
  restoredAt: ts('restored_at'),
  threadId: text('thread_id'),
}, t => [index('items_created').on(t.created)]);

export const decisions = pgTable('decisions', {
  itemId: text('item_id').primaryKey(),
  status: text('status').notNull(), // pass | edit | queued | scheduled | posting | posted | failed
  caption: text('caption'),
  note: text('note'),
  scheduleAt: ts('schedule_at'),
  tweetUrl: text('tweet_url'),
  xTweetId: text('x_tweet_id'),
  error: text('error'),
  version: integer('version'),
  requestId: text('request_id'),
  updatedAt: ts('updated_at').notNull(),
}, t => [index('decisions_request').on(t.requestId)]);

export type ScheduleMode = 'now' | 'auto' | 'at';

export const requests = pgTable('requests', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(), // post | thread | edit | batch
  itemId: text('item_id'),
  payload: jsonb('payload').$type<Record<string, any>>().notNull().default(sql`'{}'::jsonb`),
  status: text('status').notNull(), // queued | claimed | sent | working | posting | posted | done | failed | canceled
  result: text('result'),
  attempts: integer('attempts').notNull().default(0),
  runAt: ts('run_at'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
  // posting metadata
  scheduleMode: text('schedule_mode').$type<ScheduleMode>(),
  idempotencyKey: text('idempotency_key'),
  lockToken: text('lock_token'),
  claimedAt: ts('claimed_at'),
  postedAt: ts('posted_at'),
  xTweetId: text('x_tweet_id'),
  xMediaIds: jsonb('x_media_ids').$type<string[]>(),
}, t => [
  index('requests_status').on(t.status, t.runAt),
  uniqueIndex('requests_idempotency').on(t.idempotencyKey),
]);

export const kv = pgTable('kv', {
  k: text('k').primaryKey(),
  v: jsonb('v'),
  at: ts('at'),
});

export type ThreadPart = {
  itemId: string | null;
  text: string;
  url?: string | null;
  tweetId?: string | null;
  media?: { id: string; at: string } | null; // X media id uploaded for this part, reused on resume
};

export const threads = pgTable('threads', {
  id: text('id').primaryKey(),
  title: text('title'),
  batch: text('batch'),
  parts: jsonb('parts').$type<ThreadPart[]>().notNull(),
  status: text('status').notNull(), // draft | queued | posting | posted | failed | skipped | split
  requestId: text('request_id'),
  url: text('url'),
  version: integer('version').notNull().default(1),
  deferredAt: ts('deferred_at'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
}, t => [index('threads_status').on(t.status)]);

// Every object stored in Vercel Blob that items or requests point at.
export const media = pgTable('media', {
  key: text('key').primaryKey(), // Blob pathname, e.g. m/012-idea-1734700000.mp4
  url: text('url').notNull(),
  contentType: text('content_type').notNull(),
  size: bigint('size', { mode: 'number' }),
  createdAt: ts('created_at').notNull(),
});

// One row per post sent (or about to be sent) to X. Written in the same transaction that re-checks the request is still
// live, right before the API call. (request_id, part_index) is unique, so a retry, a cron overlap or a resumed thread
// can never send the same part twice. caption_hash blocks the same caption going out again from another request for 14 days.
export const xPosts = pgTable('x_posts', {
  id: text('id').primaryKey(),
  requestId: text('request_id').notNull(),
  partIndex: integer('part_index').notNull().default(0),
  captionHash: text('caption_hash').notNull(),
  status: text('status').notNull(), // pending | posted | unknown
  tweetId: text('tweet_id'),
  url: text('url'),
  num: integer('num'),
  dry: boolean('dry').notNull().default(false),
  error: text('error'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
}, t => [
  uniqueIndex('x_posts_part').on(t.requestId, t.partIndex),
  index('x_posts_caption').on(t.captionHash),
]);

// Web Push subscriptions for the owner (one row per browser/device endpoint).
export const pushSubscriptions = pgTable('push_subscriptions', {
  endpoint: text('endpoint').primaryKey(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent'),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
});

// Optional feedback when the owner skips a draft. One row per item; re-skip after undo upserts and reopens as 'open'.
export type RejectionStatus = 'open' | 'settled';
export const rejectionReasons = pgTable('rejection_reasons', {
  id: text('id').primaryKey(),
  itemId: text('item_id').notNull(),
  reason: text('reason').notNull(),
  status: text('status').$type<RejectionStatus>().notNull().default('open'), // open | settled
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
  settledAt: ts('settled_at'),
  settlementNote: text('settlement_note'),
}, t => [
  uniqueIndex('rejection_reasons_item').on(t.itemId),
  index('rejection_reasons_status').on(t.status, t.createdAt),
]);

export type Item = typeof items.$inferSelect;
export type Decision = typeof decisions.$inferSelect;
export type Request = typeof requests.$inferSelect;
export type Thread = typeof threads.$inferSelect;
export type XPost = typeof xPosts.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type RejectionReason = typeof rejectionReasons.$inferSelect;
