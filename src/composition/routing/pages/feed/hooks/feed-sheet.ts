// Which overlay the feed shows: at most one at a time, each with what it was opened for. A new key per opening starts
// its form fresh.
import type { Card, DetailTarget } from "@/entities/feed";
import { newKey } from "@/modules/device";

export type FeedSheet =
  | { readonly kind: "activity" }
  | { readonly kind: "batch"; readonly key: string }
  | { readonly kind: "detail"; readonly target: DetailTarget }
  | { readonly kind: "handoff"; readonly requestId: string }
  | { readonly card: Card; readonly key: string; readonly kind: "make-thread" }
  | { readonly kind: "none" }
  | { readonly caption: string; readonly card: Card; readonly key: string; readonly kind: "post" }
  | {
      readonly card: Card;
      readonly key: string;
      readonly kind: "regenerate";
      readonly note: string;
    }
  | { readonly kind: "skipped"; readonly key: string }
  | { readonly card: Card; readonly key: string; readonly kind: "thread" };

export const NO_SHEET: FeedSheet = { kind: "none" };

export const postSheet = (card: Card, caption = card.caption): FeedSheet => ({
  caption,
  card,
  key: newKey(),
  kind: "post",
});

export const regenerateSheet = (card: Card, note: string): FeedSheet => ({
  card,
  key: newKey(),
  kind: "regenerate",
  note,
});

export const threadSheet = (card: Card): FeedSheet => ({ card, key: newKey(), kind: "thread" });

/** The card a sheet is open for: it stays in front of the deck, waiting. */
export const heldCard = (sheet: FeedSheet) =>
  sheet.kind === "post" || sheet.kind === "regenerate" || sheet.kind === "thread"
    ? sheet.card.id
    : null;

/** The ids a details sheet is opened with, filled in one by one. */
interface TargetIds {
  itemId?: string;
  requestId?: string;
  threadId?: string;
}

/** A detail target with only the ids that are set (the live query takes optional ids, not nulls). */
export const detailTarget = (ids: {
  readonly itemId: string | null;
  readonly requestId: string | null;
  readonly threadId: string | null;
}): DetailTarget => {
  const target: TargetIds = {};
  if (ids.itemId !== null) {
    target.itemId = ids.itemId;
  }
  if (ids.requestId !== null) {
    target.requestId = ids.requestId;
  }
  if (ids.threadId !== null) {
    target.threadId = ids.threadId;
  }
  return target;
};
