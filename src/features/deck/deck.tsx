"use client";
// The swipe deck: the live queue with its front card, the card waiting behind it, cards on their way out, the hint and
// the thumb bar. Swipes, the bar and the arrow keys all run the same decisions.
import { useState } from "react";
import type { ReactNode } from "react";
import type { Card } from "@/entities/feed";
import { readPreference, useReducedMotion, writePreference } from "@/modules/device";
import { ActionBar } from "./action-bar";
import type { CardActions } from "./card-face";
import { BackCard, FrontCard, LeavingCard } from "./deck-cards";
import { pressed, useDeckFlow } from "./deck-flow";
import type { Intent } from "./deck-flow";
import { useDeckKeys } from "./deck-keys";
import type { DeckKey } from "./deck-keys";
import type { Exit, Release } from "./use-swipe";

export interface DeckHandlers extends CardActions {
  readonly onEdit: (card: Card) => void;
  /** False when the card can't go to the back (nothing else waits, or it waits for its revision). */
  readonly onLater: (card: Card) => boolean;
  readonly onPost: (card: Card) => void;
  readonly onSkip: (card: Card) => void;
}

export interface DeckProps {
  readonly cards: readonly Card[];
  /** Shown when the queue is empty. */
  readonly empty: ReactNode;
  /** A card the owner brought forward (an undo, a restore, "Open in the feed"). */
  readonly frontId: string | null;
  readonly handlers: DeckHandlers;
  /** The card whose sheet is open: it stays in front, waiting. */
  readonly heldId: string | null;
  /** Arrow keys decide (no sheet open). */
  readonly keys: boolean;
}

const HINT_KEY = "feed.hint";

export const Deck = ({ cards, empty, frontId, handlers, heldId, keys }: DeckProps) => {
  const reduced = useReducedMotion();
  const flow = useDeckFlow({ cards, frontId, heldId });
  const { front, next } = flow;
  const [hint, setHint] = useState(() => readPreference(HINT_KEY) !== "1");

  /** Record the intent and run the decision; false when the decision was refused. */
  const send = (card: Card, direction: Exit, intent: Intent) => {
    flow.intend(card, intent);
    if (hint) {
      setHint(false);
      writePreference(HINT_KEY, "1");
    }
    if (direction === "left") {
      handlers.onSkip(card);
      return true;
    }
    if (direction === "right") {
      handlers.onPost(card);
      return true;
    }
    return handlers.onLater(card);
  };

  const press = (key: DeckKey, keyboard: boolean) => {
    if (front === null) {
      return;
    }
    if (key === "edit") {
      handlers.onEdit(front);
      return;
    }
    // Keyboard decisions are instant: no flight for something done this often.
    send(front, key, pressed(keyboard ? "none" : key));
  };

  useDeckKeys({
    enabled: keys && front !== null,
    onKey: (key) => {
      press(key, true);
    },
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="deck">
      <div className="relative mx-2 min-h-0 flex-1">
        {front === null && flow.leaving.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center">{empty}</div>
        )}
        {next !== null && <BackCard card={next} key={`back:${next.id}`} />}
        {front !== null && (
          <FrontCard
            actions={handlers}
            card={front}
            held={flow.held}
            key={front.id}
            onCommit={(card: Card, release: Release) => send(card, release.direction, release)}
            onDragChange={(dragging) => {
              flow.onDragChange(dragging ? front.id : null);
            }}
            reduced={reduced}
          />
        )}
        {flow.leaving.map((entry) => (
          <LeavingCard
            key={`out:${entry.card.id}`}
            leaving={entry}
            onDone={flow.handleLeft}
            reduced={reduced}
          />
        ))}
      </div>
      {hint && front !== null && (
        <p className="px-4 pt-2 text-center text-xs text-muted-foreground" data-testid="deck-hint">
          Swipe right to post · left to skip · up on the picture for later
          <span className="hidden pointer-fine:inline"> · or use the arrow keys (↓ edit)</span>
        </p>
      )}
      <ActionBar
        disabled={front === null}
        onPress={(key) => {
          press(key, false);
        }}
      />
    </div>
  );
};
