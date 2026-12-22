"use client";
// Activity and the details sheet: every row opens its card's details; quick actions stop, undo, retry or cancel a
// request; scheduled posts can be reordered or moved to a new time; the details sheet approves, skips, regenerates,
// restores or brings the card to the front of the deck.
import { toast } from "sonner";
import type { ActivityRow, Card } from "@/entities/feed";
import type { QuickAction } from "@/features/activity";
import type { DetailHandlers } from "@/features/details";
import { formatMoment } from "@/modules/time";
import { replyOf } from "./feed-controls";
import type { FeedControls } from "./feed-controls";
import { detailTarget, NO_SHEET, postSheet, regenerateSheet, threadSheet } from "./feed-sheet";

interface ActivityOptions {
  /** Open a card big when the desktop grid is on. */
  readonly focus: (card: Card) => void;
  readonly skip: (card: Card) => Promise<void>;
}

export const useActivityActions = (controls: FeedControls, { focus, skip }: ActivityOptions) => {
  const { setFrontId, setSheet, timeZone, writes } = controls;

  const cancel = async (id: string) => {
    const reply = replyOf(await writes.requestAction("cancel", id));
    if (reply === null) {
      return;
    }
    toast(
      reply.stopped
        ? `Stopped: ${reply.up} of ${reply.of} posts are up`
        : "Stopped. Back in your feed as a draft",
    );
  };

  const retry = async (id: string) => {
    if (replyOf(await writes.requestAction("retry", id)) !== null) {
      toast("Retrying now");
    }
  };

  const toFeed = (card: Card) => {
    setSheet(NO_SHEET);
    setFrontId(card.id);
    focus(card);
  };

  const detail: DetailHandlers = {
    onCancelRegen: (card) => {
      const run = async () => {
        if (replyOf(await writes.cancelRegen(card)) !== null) {
          toast("Regeneration canceled. The card is a draft again");
        }
      };
      void run();
    },
    onCancelRequest: (id) => {
      const run = async () => {
        if (replyOf(await writes.requestAction("cancel", id)) !== null) {
          toast("Canceled");
        }
      };
      void run();
    },
    onHandoff: (id) => {
      const run = async () => {
        if (replyOf(await writes.requestAction("handoff", id)) !== null) {
          setSheet({ kind: "handoff", requestId: id });
          toast("Ready to post in X");
        }
      };
      void run();
    },
    onMarkPosted: async (id, tweetUrl) => {
      const done = replyOf(await writes.requestAction("mark_posted", id, tweetUrl)) !== null;
      if (done) {
        setSheet(NO_SHEET);
        toast("Marked as posted");
      }
      return done;
    },
    onOpenHandoff: (requestId) => {
      setSheet({ kind: "handoff", requestId });
    },
    onOpenInFeed: toFeed,
    onOpenThread: (thread) => {
      setSheet(threadSheet(thread));
    },
    onPost: (card) => {
      setSheet(postSheet(card));
    },
    onRegenerate: (card, note) => {
      setSheet(regenerateSheet(card, note));
    },
    onReschedule: async (id, at) => {
      const done = replyOf(await writes.requestAction("reschedule", id, at)) !== null;
      if (done) {
        toast(`Moved to ${formatMoment(at, timeZone)}`);
      }
      return done;
    },
    onRestore: (card) => {
      const run = async () => {
        if (replyOf(await writes.restore(card.id)) !== null) {
          toFeed(card);
          toast("Back in the feed");
        }
      };
      void run();
    },
    onRetry: (id) => {
      void retry(id);
    },
    onSkip: (card) => {
      setSheet(NO_SHEET);
      void skip(card);
    },
    onUndo: (card) => {
      const run = async () => {
        if (replyOf(await writes.undo(card.id)) !== null) {
          toFeed(card);
          toast("Back in your drafts");
        }
      };
      void run();
    },
  };

  return {
    detail,
    handleAction: (row: ActivityRow, action: QuickAction) => {
      void (action === "retry" ? retry(row.id) : cancel(row.id));
    },
    handleOpen: (row: ActivityRow) => {
      if (row.status === "awaiting_owner") {
        setSheet({ kind: "handoff", requestId: row.id });
        return;
      }
      setSheet({
        kind: "detail",
        target: detailTarget({ itemId: row.itemId, requestId: row.id, threadId: row.threadId }),
      });
    },
    handleReorder: (ids: readonly string[]) => {
      const run = async () => {
        replyOf(await writes.reorder(ids));
      };
      void run();
    },
  };
};
