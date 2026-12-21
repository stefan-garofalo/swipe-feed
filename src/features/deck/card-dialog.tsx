"use client";
// A grid tile opened big (desktop): the card's picture at full size beside its caption, facts and regeneration state,
// with the same four decisions as the deck. It is modal: the arrow keys act on this card, Escape goes back to the grid.
import { CheckIcon, ClockIcon, ListPlusIcon, PencilIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CardBadges, CardMedia, cardName, QuoteSnippet, RegenStatus } from "@/entities/feed";
import type { Card } from "@/entities/feed";
import { Button } from "@/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/ui/dialog";
import { Kbd } from "@/ui/kbd";
import { Caption, Details } from "./card-face";
import { useDeckKeys } from "./deck-keys";
import type { DeckKey } from "./deck-keys";
import type { DeckHandlers } from "./deck";

interface DecisionProps {
  readonly children: ReactNode;
  readonly hint: string;
  readonly onPress: () => void;
  readonly testId: string;
  readonly variant: "default" | "destructive" | "secondary";
}

const Decision = ({ children, hint, onPress, testId, variant }: DecisionProps) => (
  <Button className="h-11" data-testid={testId} onClick={onPress} variant={variant}>
    {children}
    <Kbd>{hint}</Kbd>
  </Button>
);

interface CardDialogProps {
  /** The card opened big, or null when closed. */
  readonly card: Card | null;
  readonly handlers: DeckHandlers;
  readonly onClose: () => void;
}

export const CardDialog = ({ card, handlers, onClose }: CardDialogProps) => {
  /** Leave the dialog first: the decision may open a sheet, or the card leaves the queue. */
  const decide = (key: DeckKey) => {
    if (card === null) {
      return;
    }
    onClose();
    if (key === "left") {
      handlers.onSkip(card);
    } else if (key === "right") {
      handlers.onPost(card);
    } else if (key === "up") {
      handlers.onLater(card);
    } else {
      handlers.onEdit(card);
    }
  };
  useDeckKeys({ enabled: card !== null, onKey: decide });
  const media = card?.thread === true ? card.parts.find((part) => part.media !== null) : card;
  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={card !== null}
    >
      {card !== null && (
        <DialogContent
          className="grid-cols-1 gap-4 sm:max-w-4xl md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]"
          data-testid="card-dialog"
        >
          <div className="relative aspect-square overflow-hidden rounded-lg bg-black md:row-span-2">
            <CardMedia
              autoPlay
              controls={media?.kind === "video"}
              fallback={card.thread ? (card.parts[0]?.text ?? card.title) : card.title}
              source={media ?? card}
            />
          </div>
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{cardName(card)}</DialogTitle>
              <DialogDescription className="sr-only">
                The card opened big, with its decisions
              </DialogDescription>
            </DialogHeader>
            {card.regen !== null && <RegenStatus regen={card.regen} />}
            <Caption card={card} />
            <CardBadges card={card} />
            <QuoteSnippet card={card} />
            {!card.thread && <Details card={card} />}
          </div>
          <DialogFooter className="flex-wrap gap-2 sm:justify-start">
            <Decision
              hint="←"
              onPress={() => {
                decide("left");
              }}
              testId="dialog-skip"
              variant="destructive"
            >
              <XIcon data-icon="inline-start" />
              Skip
            </Decision>
            <Decision
              hint="↑"
              onPress={() => {
                decide("up");
              }}
              testId="dialog-later"
              variant="secondary"
            >
              <ClockIcon data-icon="inline-start" />
              Later
            </Decision>
            <Decision
              hint="↓"
              onPress={() => {
                decide("edit");
              }}
              testId="dialog-edit"
              variant="secondary"
            >
              <PencilIcon data-icon="inline-start" />
              Needs edits
            </Decision>
            <Decision
              hint="→"
              onPress={() => {
                decide("right");
              }}
              testId="dialog-post"
              variant="default"
            >
              <CheckIcon data-icon="inline-start" />
              {card.thread ? "Open thread" : "Post"}
            </Decision>
            {!card.thread && (
              <Button
                className="h-11"
                onClick={() => {
                  onClose();
                  handlers.onMakeThread(card);
                }}
                variant="ghost"
              >
                <ListPlusIcon data-icon="inline-start" />
                Make a thread
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );
};
