"use client";
// The desktop grid: on when the window is wide and the owner chose it (remembered on this device). A tile's card opens
// big in a dialog; once it is dealt with (it left the queue), the dialog closes on its own.
import { useState } from "react";
import type { Card } from "@/entities/feed";
import { readPreference, useWide, writePreference } from "@/modules/device";

const GRID_KEY = "feed.view";

export const useGridView = (cards: readonly Card[]) => {
  const wide = useWide();
  const [gridPref, setGridPref] = useState(() => readPreference(GRID_KEY) === "grid");
  const [bigId, setBigId] = useState<string | null>(null);
  const shown = wide && gridPref;
  const big = shown && bigId !== null ? (cards.find((card) => card.id === bigId) ?? null) : null;
  return {
    /** The card opened big, while it is still in the queue. */
    big,
    /** Open a card big when the grid is on (from a tile, or "Open in the feed"). */
    focus: (card: Card) => {
      if (shown) {
        setBigId(card.id);
      }
    },
    handleClose: () => {
      setBigId(null);
    },
    shown,
    toggle: wide
      ? {
          on: gridPref,
          onToggle: () => {
            setBigId(null);
            setGridPref(!gridPref);
            writePreference(GRID_KEY, gridPref ? "card" : "grid");
          },
        }
      : null,
  };
};
