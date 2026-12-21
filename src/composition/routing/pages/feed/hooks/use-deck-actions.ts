"use client";
// The deck's decisions and the sheets they open: skip (with an Undo and the reason bar), Later (with Undo), post or
// schedule (Undo until it is handed to X reopens the sheet with the text as it was), send back for regeneration, and a
// regeneration's guidance or cancel.
import { toast } from "sonner";
import type { Card, PostInput, WriteReply } from "@/entities/feed";
import type { Outcome } from "@/integrations/effect";
import type { DeckHandlers } from "@/features/deck";
import { newKey } from "@/modules/device";
import { formatMoment } from "@/modules/time";
import { replyOf, secondsUntil, undoToast } from "./feed-controls";
import type { FeedControls } from "./feed-controls";
import { NO_SHEET, postSheet, regenerateSheet, threadSheet } from "./feed-sheet";
import type { FeedSheet } from "./feed-sheet";

export const useDeckActions = (controls: FeedControls) => {
  const { cards, setFrontId, setRejectFor, setSheet, timeZone, writes } = controls;

  /** Take a decision back: the card is a draft again, in front of the deck. */
  const undoTo = async (card: Card) => {
    setRejectFor(null);
    if (replyOf(await writes.undo(card.id)) !== null) {
      setFrontId(card.id);
    }
  };

  /** Bring a card back in front once its undo went through. */
  const backInFront = async (card: Card, undo: Promise<Outcome<WriteReply>>) => {
    if (replyOf(await undo) !== null) {
      setFrontId(card.id);
    }
  };

  const skip = async (card: Card) => {
    const reply = replyOf(await writes.skip(card));
    if (reply === null) {
      return;
    }
    if (card.thread) {
      undoToast(`Skipped ${card.parts.length} posts`, () => {
        void backInFront(card, writes.undoSkip(card));
      });
      return;
    }
    undoToast("Skipped", () => {
      void undoTo(card);
    });
    setRejectFor(card);
  };

  const later = (card: Card) => {
    if (card.regen !== null) {
      toast("It's already waiting for its revision");
      return false;
    }
    if (cards.length < 2) {
      toast("Nothing else in the queue");
      return false;
    }
    const previous = card.deferred;
    setFrontId(null);
    const send = async () => {
      if (replyOf(await writes.later(card)) === null) {
        return;
      }
      undoToast("Moved to the back", () => {
        void backInFront(card, writes.undoLater(card, previous));
      });
    };
    void send();
    return true;
  };

  /** Undo a post until it is handed to X: it stops, and the post sheet reopens with the text as it was. */
  const undoPost = async (card: Card, caption: string) => {
    if (replyOf(await writes.undo(card.id)) === null) {
      return;
    }
    setFrontId(card.id);
    setSheet(postSheet(card, caption));
    toast("Stopped. Back to your draft");
  };

  const submitPost = async (input: PostInput) => {
    const reply = replyOf(await writes.post(input));
    if (reply === null) {
      return false;
    }
    setSheet(NO_SHEET);
    setFrontId(null);
    const undo = () => {
      void undoPost(input.card, input.caption);
    };
    if (reply.when === "now") {
      undoToast(`Posting in ${secondsUntil(reply.runAt)} s`, undo, 90_000);
    } else {
      undoToast(`Scheduled ${formatMoment(reply.runAt, timeZone)}`, undo, 8000);
    }
    return true;
  };

  const submitRegenerate = async (card: Card, note: string, images: readonly string[]) => {
    if (replyOf(await writes.regenerate(card, note, images)) === null) {
      return false;
    }
    setSheet(NO_SHEET);
    setFrontId(null);
    if (card.thread) {
      toast("Sent back for regeneration. The thread stays here.");
    } else {
      undoToast("Sent back for regeneration", () => {
        void undoTo(card);
      });
    }
    return true;
  };

  const open = (sheet: FeedSheet) => {
    setRejectFor(null);
    setSheet(sheet);
  };

  const handlers: DeckHandlers = {
    onCancelRegen: (card) => {
      const cancel = async () => {
        if (replyOf(await writes.cancelRegen(card)) !== null) {
          toast("Regeneration canceled. The card is a draft again");
        }
      };
      void cancel();
    },
    onEdit: (card) => {
      open(regenerateSheet(card, card.regen?.note ?? ""));
    },
    onGuide: (card) => {
      open(regenerateSheet(card, card.regen?.note ?? ""));
    },
    onLater: later,
    onMakeThread: (card) => {
      open({ card, key: newKey(), kind: "make-thread" });
    },
    onOpenThread: (card) => {
      open(threadSheet(card));
    },
    onPost: (card) => {
      open(card.thread ? threadSheet(card) : postSheet(card));
    },
    onSkip: (card) => {
      void skip(card);
    },
  };

  return {
    handleSubmitPost: submitPost,
    handleSubmitRegenerate: submitRegenerate,
    handlers,
    skip,
    undoTo,
  };
};
