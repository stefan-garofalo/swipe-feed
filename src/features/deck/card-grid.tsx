"use client";
// The desktop grid: every card in the queue as a tile with the same four decisions. Hovering a tile plays its video and
// makes it the one the arrow keys act on; a click on its picture opens it big as the front card.
import { CheckIcon, ClockIcon, ListPlusIcon, PencilIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import {
  CardBadges,
  CardMedia,
  cardLine,
  cardName,
  QuoteSnippet,
  RegenChip,
  RegenStatus,
} from "@/entities/feed";
import type { Card } from "@/entities/feed";
import { playVideo } from "@/modules/device";
import { Button } from "@/ui/button";
import { Card as Surface, CardContent, CardFooter } from "@/ui/card";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";
import { useDeckKeys } from "./deck-keys";
import type { DeckHandlers } from "./deck";

interface TileButtonProps {
  readonly children: ReactNode;
  readonly label: string;
  readonly onPress: () => void;
  readonly variant: "default" | "destructive" | "secondary";
}

const TileButton = ({ children, label, onPress, variant }: TileButtonProps) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        className="rounded-full"
        onClick={onPress}
        size="icon-lg"
        variant={variant}
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

interface TileProps {
  readonly card: Card;
  readonly handlers: DeckHandlers;
  readonly onHover: (id: string | null) => void;
  readonly onOpen: (card: Card) => void;
}

const Tile = ({ card, handlers, onHover, onOpen }: TileProps) => {
  const media = card.thread ? card.parts.find((part) => part.media !== null) : card;
  const source = media ?? { aspect: null, kind: "text", media: null, thumb: null };
  return (
    <Surface
      className="gap-0 py-0"
      data-card-id={card.id}
      data-testid="grid-tile"
      onMouseEnter={(event) => {
        onHover(card.id);
        playVideo(event.currentTarget.querySelector("video"));
      }}
      onMouseLeave={(event) => {
        onHover(null);
        event.currentTarget.querySelector("video")?.pause();
      }}
    >
      <button
        aria-label="Open this card"
        className="relative aspect-square w-full cursor-zoom-in"
        onClick={() => {
          onOpen(card);
        }}
        type="button"
      >
        <CardMedia fallback="Aa" fit="cover" source={source} />
        <span className="absolute top-2 left-2">
          <RegenChip card={card} />
        </span>
      </button>
      <CardContent className="flex flex-1 flex-col gap-2 py-3">
        {card.regen !== null && <RegenStatus regen={card.regen} />}
        <p className="line-clamp-3 text-sm" title={cardLine(card)}>
          {cardLine(card)}
        </p>
        <CardBadges card={card} />
        <span className="text-xs text-muted-foreground">{cardName(card)}</span>
        <QuoteSnippet card={card} />
      </CardContent>
      <CardFooter className="flex items-center justify-end gap-2 py-3">
        {!card.thread && (
          <Button
            className="mr-auto"
            onClick={() => {
              handlers.onMakeThread(card);
            }}
            size="sm"
            variant="ghost"
          >
            <ListPlusIcon data-icon="inline-start" />
            Thread
          </Button>
        )}
        <TileButton
          label="Skip (←)"
          onPress={() => {
            handlers.onSkip(card);
          }}
          variant="destructive"
        >
          <XIcon />
        </TileButton>
        <TileButton
          label="Send to back (↑)"
          onPress={() => {
            handlers.onLater(card);
          }}
          variant="secondary"
        >
          <ClockIcon />
        </TileButton>
        <TileButton
          label="Needs edits (↓)"
          onPress={() => {
            handlers.onEdit(card);
          }}
          variant="secondary"
        >
          <PencilIcon />
        </TileButton>
        <TileButton
          label={card.thread ? "Open thread (→)" : "Post (→)"}
          onPress={() => {
            handlers.onPost(card);
          }}
          variant="default"
        >
          <CheckIcon />
        </TileButton>
      </CardFooter>
    </Surface>
  );
};

interface CardGridProps {
  readonly cards: readonly Card[];
  readonly empty: ReactNode;
  readonly handlers: DeckHandlers;
  readonly keys: boolean;
  /** Open a tile's card big (as the front card). */
  readonly onOpen: (card: Card) => void;
}

export const CardGrid = ({ cards, empty, handlers, keys, onOpen }: CardGridProps) => {
  const [hovered, setHovered] = useState<string | null>(null);
  useDeckKeys({
    enabled: keys && cards.length > 0,
    onKey: (key) => {
      const card = cards.find((item) => item.id === hovered) ?? cards[0];
      if (card === undefined) {
        return;
      }
      if (key === "left") {
        handlers.onSkip(card);
      } else if (key === "right") {
        handlers.onPost(card);
      } else if (key === "up") {
        handlers.onLater(card);
      } else {
        handlers.onEdit(card);
      }
    },
  });
  if (cards.length === 0) {
    return <div className="flex flex-1 items-center justify-center">{empty}</div>;
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6" data-testid="grid">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
        {cards.map((card) => (
          <Tile
            card={card}
            handlers={handlers}
            key={card.id}
            onHover={setHovered}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  );
};
