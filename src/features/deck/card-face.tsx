"use client";
// What a swipe card shows: the media on top (with the regeneration chip, the decision stamps and a sound toggle for
// video), and below it the regeneration state, the caption, the card's facts and its small actions. Drafted threads
// show their first piece and a strip of every post.
import { ChevronDownIcon, ListPlusIcon, Volume2Icon, VolumeXIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { Ref } from "react";
import {
  captionHint,
  CardBadges,
  CardMedia,
  cardName,
  NotesText,
  QuoteSnippet,
  RegenChip,
  RegenStatus,
} from "@/entities/feed";
import type { Card } from "@/entities/feed";
import { Button } from "@/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";

export interface CardActions {
  readonly onCancelRegen: (card: Card) => void;
  readonly onGuide: (card: Card) => void;
  readonly onMakeThread: (card: Card) => void;
  readonly onOpenThread: (card: Card) => void;
}

interface StampsProps {
  readonly go: string;
  readonly stampRefs?: Ref<HTMLDivElement>;
}

/** POST / SKIP / LATER, faded in by the drag (their opacity is written per frame by the gesture). */
const Stamps = ({ go, stampRefs }: StampsProps) => (
  <div aria-hidden="true" className="pointer-events-none absolute inset-0" ref={stampRefs}>
    <span
      className="absolute top-6 left-5 -rotate-12 rounded-lg border-4 border-primary px-3 py-1 text-2xl font-black tracking-wider text-primary opacity-0"
      data-stamp="right"
    >
      {go}
    </span>
    <span
      className="absolute top-6 right-5 rotate-12 rounded-lg border-4 border-destructive px-3 py-1 text-2xl font-black tracking-wider text-destructive opacity-0"
      data-stamp="left"
    >
      SKIP
    </span>
    <span
      className="absolute inset-x-0 bottom-8 mx-auto w-fit rounded-lg border-4 border-foreground px-3 py-1 text-2xl font-black tracking-wider text-foreground opacity-0"
      data-stamp="up"
    >
      LATER
    </span>
  </div>
);

const SoundToggle = ({
  videoRef,
}: {
  readonly videoRef: React.RefObject<HTMLVideoElement | null>;
}) => {
  const [muted, setMuted] = useState(true);
  return (
    <Button
      aria-label={muted ? "Sound on" : "Sound off"}
      aria-pressed={!muted}
      className="absolute right-3 bottom-3 rounded-full"
      data-no-drag=""
      onClick={() => {
        const video = videoRef.current;
        if (video !== null) {
          video.muted = !muted;
        }
        setMuted(!muted);
      }}
      size="icon-lg"
      variant="secondary"
    >
      {muted ? <VolumeXIcon /> : <Volume2Icon />}
    </Button>
  );
};

export const Caption = ({ card }: { readonly card: Card }) => {
  if (card.thread) {
    return <p className="text-base whitespace-pre-wrap">{card.parts[0]?.text ?? card.title}</p>;
  }
  return card.caption === "" ? (
    <p className="text-base text-muted-foreground italic" data-testid="caption-hint">
      {captionHint(card)}
    </p>
  ) : (
    <p className="text-base whitespace-pre-wrap">{card.caption}</p>
  );
};

/** Notes, source and caption options, folded away until asked for. */
export const Details = ({ card }: { readonly card: Card }) => {
  const lines = [
    card.numbers,
    card.source === "" ? "" : `Source: ${card.source}`,
    ...card.alts.map((alt) => `“${alt}”`),
  ].filter((line) => line !== "");
  if (lines.length === 0) {
    return null;
  }
  return (
    <Collapsible className="group/details flex flex-col gap-2">
      <CollapsibleTrigger asChild>
        <Button
          className="self-start"
          data-no-drag=""
          data-testid="card-details"
          size="sm"
          variant="ghost"
        >
          Details
          <ChevronDownIcon
            className="transition-transform duration-200 group-data-[state=open]/details:rotate-180"
            data-icon="inline-end"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 text-sm whitespace-pre-wrap text-muted-foreground">
        {lines.map((line) => (
          <NotesText key={line} text={line} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
};

const ThreadStrip = ({ card }: { readonly card: Card }) => (
  <div className="flex gap-1.5 overflow-x-auto pb-1" data-no-drag="">
    {card.parts.slice(0, 12).map((part, index) => (
      <div
        className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted text-xs text-muted-foreground"
        // Thread parts have no id of their own; their order is their identity here.
        // oxlint-disable-next-line react/no-array-index-key -- parts are positional
        key={index}
      >
        {part.thumb === null ? (
          "Aa"
        ) : (
          <CardMedia
            fallback=""
            fit="cover"
            source={{ ...part, kind: "still", media: part.thumb }}
          />
        )}
      </div>
    ))}
  </div>
);

interface CardFaceProps {
  /** The front card's controls; null for the card behind it and cards on their way out. */
  readonly actions: CardActions | null;
  readonly card: Card;
  readonly stampRefs?: Ref<HTMLDivElement>;
}

export const CardFace = ({ actions, card, stampRefs }: CardFaceProps) => {
  const front = actions !== null;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const first = card.thread ? card.parts.find((part) => part.media !== null) : undefined;
  const source = first ?? card;
  const fallback = card.thread
    ? (card.parts[0]?.text ?? card.title)
    : ([card.title, card.numbers, "Text post"].find((text) => text !== "") ?? "Text post");
  return (
    <>
      <div className="relative min-h-0 flex-1 touch-none" data-swipe-media="">
        <CardMedia autoPlay={front} fallback={fallback} source={source} videoRef={videoRef} />
        <div className="absolute top-3 left-3">
          <RegenChip card={card} />
        </div>
        <Stamps go={card.thread ? "OPEN" : "POST"} stampRefs={stampRefs} />
        {front && source.kind === "video" && source.media !== null && (
          <SoundToggle videoRef={videoRef} />
        )}
      </div>
      {/* A scroller sets its own touch-action (the card's does not reach past it): it scrolls vertically and leaves a
          sideways drag to the swipe. */}
      <div className="flex max-h-[45%] shrink-0 touch-pan-y flex-col gap-3 overflow-x-hidden overflow-y-auto overscroll-contain p-4">
        {card.regen !== null && (
          <RegenStatus
            actions={
              actions === null ? undefined : (
                <>
                  <Button
                    data-no-drag=""
                    data-testid="regen-guide"
                    onClick={() => {
                      actions.onGuide(card);
                    }}
                    size="sm"
                    variant="outline"
                  >
                    {card.regen.status === "failed" ? "Try again" : "Change guidance"}
                  </Button>
                  <Button
                    data-no-drag=""
                    data-testid="regen-cancel"
                    onClick={() => {
                      actions.onCancelRegen(card);
                    }}
                    size="sm"
                    variant="ghost"
                  >
                    Cancel regeneration
                  </Button>
                </>
              )
            }
            regen={card.regen}
          />
        )}
        {card.thread && <ThreadStrip card={card} />}
        <Caption card={card} />
        <div className="flex flex-col gap-2">
          <CardBadges card={card} />
          <span className="text-sm text-muted-foreground">{cardName(card)}</span>
          <QuoteSnippet card={card} />
        </div>
        {!card.thread && <Details card={card} />}
        {actions !== null && (
          <div className="flex flex-wrap gap-2">
            {card.thread ? (
              <Button
                data-no-drag=""
                data-testid="open-thread"
                onClick={() => {
                  actions.onOpenThread(card);
                }}
                variant="secondary"
              >
                Open thread
              </Button>
            ) : (
              <Button
                data-no-drag=""
                data-testid="make-thread"
                onClick={() => {
                  actions.onMakeThread(card);
                }}
                size="sm"
                variant="ghost"
              >
                <ListPlusIcon data-icon="inline-start" />
                Make a thread
              </Button>
            )}
          </div>
        )}
      </div>
    </>
  );
};
