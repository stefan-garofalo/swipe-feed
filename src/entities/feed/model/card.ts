// A feed card as the phone works with it: a draft (caption, media, notes) or a drafted thread (parts), plus where it
// stands (Later, out for regeneration, its rejection reason). The shapes come from the live Convex queries; a thread
// card and a draft are normalized into one Card here, so views never branch on missing fields.
import type { FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import { quoteUrl } from "@convex/lib/text";

type LiveFeed = FunctionReturnType<typeof api.live.feed>;
/** A card as the live feed sends it: a draft, or a drafted thread. */
export type LiveCard = LiveFeed["items"][number];
type DraftCard = Exclude<LiveCard, { readonly thread: true }>;
/** A drafted thread as the live queries send it. */
export type LiveThread = Extract<LiveCard, { readonly thread: true }>;
type LivePart = LiveThread["parts"][number];
type FullPart = Extract<LivePart, { readonly kind: string }>;
type LiveDetail = FunctionReturnType<typeof api.live.detail>;
type LiveDetailItem = NonNullable<LiveDetail["item"]>;

export type Quote = NonNullable<DraftCard["quote"]>;
/** A card sent back for regeneration: the edit request's live state and the owner's guidance. */
export type Regen = NonNullable<LiveCard["regen"]>;
export type Rejection = NonNullable<LiveDetailItem["rejection"]>;
export type Decision = NonNullable<LiveDetailItem["decision"]>;

/** One post of a thread; a text post has no piece behind it. */
export interface Part extends Omit<FullPart, "alts"> {
  readonly alts: readonly string[];
}

/** What a landed regeneration kept vs changed (phone Updated summary). */
export interface RevisionSummary {
  readonly changed: readonly string[];
  readonly changedAlts: readonly number[];
  readonly kept: readonly string[];
}

export interface Card extends Omit<DraftCard, "alts" | "revision"> {
  readonly alts: readonly string[];
  /** A skip the agent's sync imported (Skipped list only). */
  readonly imported: boolean;
  readonly parts: readonly Part[];
  readonly rejection: Rejection | null;
  readonly revision: RevisionSummary | null;
  readonly skippedAt: string | null;
  /** A thread's own status (draft, queued, posted...); empty for drafts. */
  readonly status: string;
  readonly thread: boolean;
  readonly threadId: string;
  readonly url: string | null;
}

/** Where a draft is now: in the swipe queue, out for regeneration, skipped, or its decision's status. */
export type Where =
  | "edit"
  | "failed"
  | "pass"
  | "posted"
  | "posting"
  | "queue"
  | "queued"
  | "scheduled"
  | "skipped";

/** A card in the details sheet, with its decision and where it is now. */
export interface DetailItem extends Card {
  readonly decision: Decision | null;
  readonly where: string;
}

const partOf = (part: LivePart): Part =>
  "kind" in part
    ? part
    : {
        ...part,
        alts: [],
        aspect: null,
        itemTitle: "",
        kind: "text",
        media: null,
        num: null,
        numbers: "",
        source: "",
        thumb: null,
      };

const CARD_EXTRAS = { imported: false, rejection: null, skippedAt: null } as const;

/** A thread card has no caption side: those fields read as empty. */
const threadCard = (thread: LiveThread): Card => ({
  ...thread,
  ...CARD_EXTRAS,
  alts: [],
  aspect: null,
  caption: "",
  edited: false,
  inThread: null,
  kind: "text",
  media: null,
  num: null,
  numbers: "",
  parts: thread.parts.map(partOf),
  quote: null,
  revision: null,
  source: "",
  thumb: null,
});

/** One Card for a draft or a thread from the live queries; `regen` is null where the query has none. */
export const toCard = (live: LiveCard | LiveThread): Card =>
  "thread" in live
    ? threadCard(live)
    : { ...live, ...CARD_EXTRAS, parts: [], status: "", thread: false, threadId: "", url: null };

/** A drafted thread from the details query (no regeneration state there). */
export const threadToCard = (thread: Omit<LiveThread, "regen">): Card =>
  threadCard({ ...thread, regen: null });

/** The details query's item as a DetailItem. */
export const toDetailItem = (item: LiveDetailItem): DetailItem => ({
  ...item,
  imported: false,
  parts: [],
  regen: null,
  skippedAt: null,
  status: "",
  thread: false,
  threadId: "",
  url: null,
});

// ---- pure rules ----

export const REGEN_STEPS = ["Sent", "In progress", "Updated"] as const;

interface RegenStage {
  readonly label: string;
  /** How many of REGEN_STEPS are done (0 for a canceled or failed request). */
  readonly step: number;
}

const REGEN_STAGES = new Map<string, RegenStage>([
  ["canceled", { label: "Regeneration canceled", step: 0 }],
  ["claimed", { label: "In progress", step: 2 }],
  ["done", { label: "Revision ready, landing now", step: 3 }],
  ["failed", { label: "Regeneration failed", step: 0 }],
  ["queued", { label: "Sent to your agent", step: 1 }],
  ["sent", { label: "Sent to your agent", step: 1 }],
  ["working", { label: "Regenerating…", step: 2 }],
]);

export const regenStage = (regen: Regen): RegenStage =>
  REGEN_STAGES.get(regen.status) ?? { label: regen.status, step: 1 };

const THREAD_TAGS = new Map([
  ["claimed", "Thread posting"],
  ["done", "Thread posted"],
  ["posted", "Thread posted"],
  ["posting", "Thread posting"],
  ["queued", "Thread posting"],
  ["scheduled", "Thread posting"],
]);

/** A piece stays its own card when a thread uses it; the tag says how that thread is doing. */
export const threadTag = (card: Card) =>
  card.inThread === null || card.thread ? null : (THREAD_TAGS.get(card.inThread) ?? "In a thread");

/** The safe X link of the card's quoted post, or null. */
export const quoteHref = (card: Pick<Card, "quote">) =>
  card.quote === null ? null : quoteUrl(card.quote.url);

/** What a card says when it has no caption yet: its first note line, or how many options it has. */
export const captionHint = (card: Card) => {
  if (card.numbers !== "") {
    return `No caption yet: ${card.numbers.split("\n")[0] ?? ""}`;
  }
  if (card.alts.length > 0) {
    return `No caption yet · ${card.alts.length} option${card.alts.length > 1 ? "s" : ""}`;
  }
  return "No caption yet";
};

/** The line a list row shows for a card. */
export const cardLine = (card: Card) => {
  if (card.thread) {
    return card.parts[0]?.text ?? card.title;
  }
  if (card.caption !== "") {
    return card.caption;
  }
  return card.numbers === "" ? card.title : card.numbers;
};

/** The card's name: "#12 · Title", or the thread's title. */
export const cardName = (card: Card) =>
  card.thread || card.num === null ? card.title : `#${card.num} · ${card.title}`;

/** The picture a small view shows: a draft's still or poster, or a thread's first piece with media. */
export const cardThumb = (card: Card) => {
  if (card.thread) {
    return card.parts.find((part) => part.thumb !== null)?.thumb ?? null;
  }
  return card.thumb ?? (card.kind === "video" ? null : card.media);
};

/** Caption options other than the caption itself, without repeats. */
export const captionOptions = (alts: readonly string[], caption: string) => [
  ...new Set(alts.filter((alt) => alt !== "" && alt !== caption)),
];

/**
 * Caption that will go out (or went out): the decision's pick when the card is approved, else the draft's caption.
 * The details sheet must not fall back to the title here — that is already the piece name.
 */
export const attachedCaption = (item: Pick<DetailItem, "caption" | "decision">): string => {
  const picked = item.decision?.caption?.trim() ?? "";
  return picked === "" ? item.caption : picked;
};

/** What the details sheet calls the caption, from where the card is now. */
export const captionLabel = (where: string): string => {
  if (where === "awaiting_owner") {
    return "Caption to post in X";
  }
  if (where === "posting" || where === "queued" || where === "scheduled") {
    return "Scheduled caption";
  }
  if (where === "done" || where === "posted") {
    return "Posted caption";
  }
  return "Caption";
};

/** Picture the details sheet shows: full media, or the thumb when that is all there is. */
export const detailMedia = (item: Pick<DetailItem, "media" | "thumb">): string | null =>
  item.media ?? item.thumb;
