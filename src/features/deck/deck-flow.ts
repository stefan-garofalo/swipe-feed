"use client";
// Which card is in front, and how the one before it leaves. The order is the live feed's; the card in use (dragged,
// held by its open sheet, or brought forward by the owner) is pinned in front. When the front card changes, the old
// one flies out the way it was sent (its recorded intent), fades when it vanished for another reason, or simply steps
// back when the feed only moved it.
import { useCallback, useState } from "react";
import type { Card } from "@/entities/feed";
import type { Point } from "@/modules/gestures";
import type { Leaving } from "./deck-cards";
import type { Exit } from "./use-swipe";

export interface Intent {
  /** "none": decided by keyboard, which never animates. */
  readonly direction: Exit | "none";
  readonly offset: Point;
  readonly velocity: Point;
}

const AT_REST: Point = { x: 0, y: 0 };

/** A button press flings the card from rest. */
export const pressed = (direction: Exit | "none"): Intent => ({
  direction,
  offset: AT_REST,
  velocity: AT_REST,
});

const pinFirst = (cards: readonly Card[], id: string | null) => {
  const pinned = id === null ? undefined : cards.find((card) => card.id === id);
  return pinned === undefined ? cards : [pinned, ...cards.filter((card) => card !== pinned)];
};

/** How the card that was in front leaves, if it animates at all. */
const exitOf = (
  card: Card,
  intent: Intent | undefined,
  gone: boolean,
  wasHeld: boolean,
): Leaving | null => {
  // A right swipe only counts once its sheet finished: the card was held when it went.
  const honored = intent !== undefined && (intent.direction !== "right" || wasHeld);
  if (honored) {
    return intent.direction === "none" ? null : { ...intent, card, direction: intent.direction };
  }
  if (gone && intent?.direction !== "none") {
    return { card, direction: "fade", offset: AT_REST, velocity: AT_REST };
  }
  return null;
};

interface Shown {
  readonly card: Card | null;
  readonly held: boolean;
}

interface FlowInput {
  readonly cards: readonly Card[];
  readonly frontId: string | null;
  readonly heldId: string | null;
}

export const useDeckFlow = ({ cards, frontId, heldId }: FlowInput) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [intents, setIntents] = useState<ReadonlyMap<string, Intent>>(new Map());
  const [leaving, setLeaving] = useState<readonly Leaving[]>([]);

  // Stable: a leaving card's animation must not restart when the deck re-renders.
  const handleLeft = useCallback((id: string) => {
    setLeaving((current) => current.filter((entry) => entry.card.id !== id));
  }, []);

  const going = new Set(leaving.map((entry) => entry.card.id));
  const ordered = pinFirst(
    cards.filter((card) => !going.has(card.id)),
    draggingId ?? heldId ?? frontId,
  );
  const front = ordered[0] ?? null;
  const held = front !== null && front.id === heldId;

  // Adjust during render when the front card changes (React's "previous value" pattern, no effect).
  const [shown, setShown] = useState<Shown>({ card: front, held });
  if (front?.id !== shown.card?.id) {
    const old = shown.card;
    setShown({ card: front, held });
    if (old !== null) {
      const exit = exitOf(
        old,
        intents.get(old.id),
        !cards.some((card) => card.id === old.id),
        shown.held,
      );
      if (exit !== null) {
        setLeaving([...leaving, exit]);
      }
      if (intents.has(old.id)) {
        const rest = new Map(intents);
        rest.delete(old.id);
        setIntents(rest);
      }
    }
  } else if (shown.held !== held) {
    setShown({ card: front, held });
  }

  return {
    front,
    handleLeft,
    held,
    /** Record how a card is being sent, before its decision runs. */
    intend: (card: Card, intent: Intent) => {
      setIntents(new Map(intents).set(card.id, intent));
    },
    leaving,
    next: ordered[1] ?? null,
    onDragChange: (id: string | null) => {
      setDraggingId(id);
    },
  };
};
