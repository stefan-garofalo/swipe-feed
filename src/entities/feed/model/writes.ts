// The port of the owner's writes on the feed: what the deck, sheets and Activity can ask for. The remote Data Source
// implements it with Convex mutations; features take it as an input.
import type { Outcome } from "@/integrations/effect";
import type { Card } from "./card";
import type { WriteReply } from "./replies";

export interface PostInput {
  readonly caption: string;
  readonly card: Card;
  /** Idempotency key: a retried tap must not queue a second post. */
  readonly key: string;
  readonly quoteUrl: string | null;
  readonly scheduleAt: string | null;
  readonly when: When;
}

export interface ThreadPartInput {
  readonly itemId: string | null;
  readonly text: string;
}

export interface ThreadPostInput {
  readonly parts: readonly ThreadPartInput[];
  readonly scheduleAt: string | null;
  readonly threadId: string;
  readonly title: string;
  readonly when: When;
}

/** Post now, the next hot-hours slot ("auto"), or a picked time ("at"). */
export type When = "at" | "auto" | "now";

export type RequestAction =
  | "cancel"
  | "drop_quote"
  | "handoff"
  | "mark_posted"
  | "reschedule"
  | "retry";

export type Write = Promise<Outcome<WriteReply>>;

export interface FeedWrites {
  readonly batch: (input: { count: number; images: readonly string[]; text: string }) => Write;
  readonly cancelRegen: (card: Card) => Write;
  readonly later: (card: Card) => Write;
  readonly makeThread: (itemIds: readonly string[]) => Write;
  readonly post: (input: PostInput) => Write;
  readonly postThread: (input: ThreadPostInput) => Write;
  readonly regenerate: (card: Card, note: string, images: readonly string[]) => Write;
  readonly reorder: (ids: readonly string[]) => Write;
  readonly requestAction: (action: RequestAction, id: string, scheduleAt?: string) => Write;
  readonly restore: (itemId: string) => Write;
  readonly saveReason: (itemId: string, reason: string) => Write;
  readonly saveThread: (
    threadId: string,
    parts: readonly ThreadPartInput[],
    title: string,
  ) => Write;
  readonly skip: (card: Card) => Write;
  readonly splitThread: (threadId: string) => Write;
  /** Take back a decision on a draft: it is a draft in the queue again. */
  readonly undo: (itemId: string) => Write;
  readonly undoLater: (card: Card, previous: string | null) => Write;
  readonly undoSkip: (card: Card) => Write;
  readonly undoThreadPost: (threadId: string) => Write;
}
