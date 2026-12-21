"use client";
// Threads: make one from picked pieces, save edits, post or schedule it (Undo until its first post is handed to X; a
// thread partly up stops instead), delete it, or ask the agent to rework it.
import { toast } from "sonner";
import type { Card, ThreadPartInput, ThreadPostInput } from "@/entities/feed";
import { formatMoment } from "@/modules/time";
import { replyOf, secondsUntil, undoToast } from "./feed-controls";
import type { FeedControls } from "./feed-controls";
import { NO_SHEET, regenerateSheet, threadSheet } from "./feed-sheet";

export const useThreadActions = ({ setFrontId, setSheet, timeZone, writes }: FeedControls) => {
  const undoPost = async (card: Card) => {
    const reply = replyOf(await writes.undoThreadPost(card.threadId));
    if (reply === null) {
      return;
    }
    if (reply.stopped) {
      toast(
        `Stopped: ${reply.up} of ${reply.of} posts are up. Retry in Activity finishes the rest.`,
        {
          duration: 6000,
        },
      );
      return;
    }
    setFrontId(card.id);
    setSheet(threadSheet(card));
    toast("Stopped. Back to your draft");
  };

  return {
    handleAskAgent: (thread: Card) => {
      setSheet(regenerateSheet(thread, ""));
    },
    handleMake: async (itemIds: readonly string[]) => {
      const reply = replyOf(await writes.makeThread(itemIds));
      if (reply?.thread === null || reply === null) {
        return false;
      }
      setSheet(threadSheet(reply.thread));
      return true;
    },
    /** `card` is the thread as it was posted, so an undo reopens the editor with these posts. */
    handlePost: async (input: ThreadPostInput, card: Card) => {
      const reply = replyOf(await writes.postThread(input));
      if (reply === null) {
        return false;
      }
      setSheet(NO_SHEET);
      setFrontId(null);
      const undo = () => {
        void undoPost(card);
      };
      if (reply.when === "now") {
        undoToast(
          `Posting ${input.parts.length} posts in ${secondsUntil(reply.runAt)} s`,
          undo,
          90_000,
        );
      } else {
        undoToast(`Scheduled ${formatMoment(reply.runAt, timeZone)}`, undo, 8000);
      }
      return true;
    },
    handleSave: async (threadId: string, parts: readonly ThreadPartInput[], title: string) =>
      replyOf(await writes.saveThread(threadId, parts, title)) !== null,
    handleSplit: async (threadId: string) => {
      if (replyOf(await writes.splitThread(threadId)) === null) {
        return false;
      }
      setSheet(NO_SHEET);
      toast("Thread deleted. The pieces are still in your feed");
      return true;
    },
  };
};
