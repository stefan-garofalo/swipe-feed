// What the feed's action hooks share: the live queue, the writes, and the page state they steer (which sheet is open,
// which card is brought to the front, which skip asks for its reason). Plus the toast wording rules.
import { toast } from "sonner";
import type { Card, FeedWrites, WriteReply } from "@/entities/feed";
import type { Outcome } from "@/integrations/effect";
import type { FeedSheet } from "./feed-sheet";

export interface FeedControls {
  readonly cards: readonly Card[];
  readonly setFrontId: (id: string | null) => void;
  readonly setRejectFor: (card: Card | null) => void;
  readonly setSheet: (sheet: FeedSheet) => void;
  readonly timeZone: string;
  readonly writes: FeedWrites;
}

/** A toast with Undo. */
export const undoToast = (text: string, onUndo: () => void, duration = 5000) => {
  toast(text, { action: { label: "Undo", onClick: onUndo }, duration });
};

/** The reply, or null after showing why the write failed (a signed-out answer is already on its way to /login). */
export const replyOf = (outcome: Outcome<WriteReply>) => {
  if (outcome.ok) {
    return outcome.value;
  }
  if (outcome.message !== "sign in") {
    toast.error(outcome.message);
  }
  return null;
};

/** Seconds until a "Post now" goes out (its undo hold). */
export const secondsUntil = (iso: string | null) =>
  Math.max(1, Math.round((new Date(iso ?? Date.now()).getTime() - Date.now()) / 1000));
