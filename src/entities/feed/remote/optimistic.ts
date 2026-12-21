// Optimistic edits of the live feed: a decided card leaves the queue at once and a deferred one moves to the back, so
// the deck never waits on the network. Convex replaces them with the server's result as soon as it arrives (or drops
// them when the write fails, which puts the card back).
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { LiveCard } from "../model/card";

type Reorder = (items: readonly LiveCard[], id: string) => LiveCard[];

const editFeed = (store: OptimisticLocalStore, id: string, reorder: Reorder) => {
  for (const { args, value } of store.getAllQueries(api.live.feed)) {
    if (value !== undefined) {
      store.setQuery(api.live.feed, args, { ...value, items: reorder(value.items, id) });
    }
  }
};

const without: Reorder = (items, id) => items.filter((card) => card.id !== id);

const toBack: Reorder = (items, id) => [
  ...without(items, id),
  ...items.filter((card) => card.id === id),
];

/** The card leaves the swipe queue (skipped, approved, sent for regeneration, thread posted). */
export const removeCard = (store: OptimisticLocalStore, id: string) => {
  editFeed(store, id, without);
};

/** The card goes to the back of the queue (Later). */
export const moveCardToBack = (store: OptimisticLocalStore, id: string) => {
  editFeed(store, id, toBack);
};
