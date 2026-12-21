// What the phone works with: feed cards (drafts and drafted threads), as /api/feed and the live Convex query send them.
import type { JsonRecord } from "@/lib/json";

export interface Quote {
  handle: string;
  name: string;
  text: string;
  url: string;
}

/** A card sent back for regeneration: the edit request's live state and the owner's guidance. */
export interface Regen {
  at: string | null;
  claimedAt: string | null;
  images: number;
  note: string;
  requestId: string;
  result: string | null;
  status: string;
  updated: string | null;
}

export interface Rejection {
  createdAt: string | null;
  id: string;
  itemId: string;
  reason: string;
  settledAt: string | null;
  settlementNote: string | null;
  status: "open" | "settled";
}

export interface Part {
  alts?: string[];
  aspect?: number | null;
  itemId: string | null;
  itemTitle?: string;
  kind?: string;
  media?: string | null;
  num?: number | null;
  numbers?: string;
  source?: string;
  text: string;
  thumb?: string | null;
  url?: string | null;
}

export interface Card {
  alts: string[];
  aspect: number | null;
  batch: string | null;
  caption: string;
  created: string | null;
  deferred: string | null;
  edited: boolean;
  id: string;
  imported?: boolean;
  inThread: string | null;
  kind: string;
  media: string | null;
  num: number | null;
  numbers: string;
  parts: Part[];
  quote: Quote | null;
  regen: Regen | null;
  rejection?: Rejection | null;
  restored?: boolean;
  skippedAt?: string | null;
  source: string;
  thread: boolean;
  threadId: string;
  thumb: string | null;
  title: string;
  version: number;
}

export interface XState {
  canUploadMedia: boolean;
  configured: boolean;
  connected: boolean;
  dryRun: boolean;
  needsReconnect: string | null;
  username: string | null;
}

export interface Schedule {
  dryRun?: boolean;
  holdSeconds?: number;
  spacingMin?: number;
  timeZone?: string;
  windowEnd?: number;
  windowStart?: number;
}

/** Status fields that come with every feed snapshot. */
export interface FeedStatus {
  agent: { at: string | null; info: unknown } | null;
  dueSince: string | null;
  failed: number;
  open: number;
  publisher: { at: string | null; info: unknown } | null;
  waitingSince: string | null;
  webhook?: boolean;
}

export interface FeedSnapshot extends FeedStatus {
  blobAccess?: "private" | "public";
  captionMax?: number;
  convexUrl?: string | null;
  items: Card[];
  schedule?: Schedule;
  x?: XState;
  xAccount?: Omit<XState, "configured" | "dryRun">;
}

export interface ActivityRow {
  created: string | null;
  id: string;
  itemId: string | null;
  kind: string;
  num: number | null;
  payload: JsonRecord;
  result: string | null;
  runAt: string | null;
  status: string;
  threadId: string | null;
  thumb: string | null;
  title: string | null;
  updated: string | null;
  url: string | null;
  when: string | null;
}

type RawCard = Partial<Card> & { id: string };

/** The caption side of a card: thread cards have none of these. */
const draftFields = (raw: RawCard) => ({
  alts: raw.alts ?? [],
  aspect: raw.aspect ?? null,
  caption: raw.caption ?? "",
  kind: raw.kind ?? "text",
  media: raw.media ?? null,
  numbers: raw.numbers ?? "",
  quote: raw.quote ?? null,
  source: raw.source ?? "",
  thumb: raw.thumb ?? null,
});

/** Where the card stands in the queue and its review history. */
const stateFields = (raw: RawCard) => ({
  batch: raw.batch ?? null,
  created: raw.created ?? null,
  deferred: raw.deferred ?? null,
  edited: raw.edited ?? false,
  imported: raw.imported,
  inThread: raw.inThread ?? null,
  regen: raw.regen ?? null,
  rejection: raw.rejection ?? null,
  restored: raw.restored,
  skippedAt: raw.skippedAt ?? null,
});

/** Normalize a card from the server: thread cards have no caption fields, drafts have no parts. */
export const asCard = (raw: RawCard): Card => ({
  ...draftFields(raw),
  ...stateFields(raw),
  id: raw.id,
  num: raw.num ?? null,
  parts: raw.parts ?? [],
  thread: raw.thread ?? false,
  threadId: raw.threadId ?? "",
  title: raw.title ?? "",
  version: raw.version ?? 0,
});
