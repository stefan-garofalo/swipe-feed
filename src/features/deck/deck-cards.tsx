"use client";
// The three layers of the deck: the front card (draggable), the next card waiting behind it, and cards on their way
// out. A leaving card keeps the finger's velocity and flies off the side it was swiped to; with reduced motion it
// fades instead.
import { useEffect, useRef } from "react";
import type { Card } from "@/entities/feed";
import { FLING, runSpring } from "@/modules/gestures";
import type { Point } from "@/modules/gestures";
import { Card as Surface } from "@/ui/card";
import { cn } from "@/ui/utils";
import { CardFace } from "./card-face";
import type { CardActions } from "./card-face";
import { poseOf, useSwipe } from "./use-swipe";
import type { Exit, Release } from "./use-swipe";

const SURFACE =
  "absolute inset-0 gap-0 overflow-hidden rounded-3xl py-0 shadow-xl select-none [-webkit-touch-callout:none]";

interface FrontCardProps {
  readonly actions: CardActions;
  readonly card: Card;
  /** Its sheet is open: it waits nudged to the right. */
  readonly held: boolean;
  readonly onCommit: (card: Card, release: Release) => boolean;
  readonly onDragChange: (dragging: boolean) => void;
  readonly reduced: boolean;
}

export const FrontCard = ({
  actions,
  card,
  held,
  onCommit,
  onDragChange,
  reduced,
}: FrontCardProps) => {
  const { cardRef, handlers, stampsRef } = useSwipe({
    onCommit: (release) => onCommit(card, release),
    onDragChange,
    reduced,
  });
  return (
    <div
      className="absolute inset-0 transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-[held=true]:translate-x-15 data-[held=true]:rotate-3 motion-reduce:transition-none"
      data-held={held}
    >
      <Surface
        className={cn(SURFACE, "deck-front touch-pan-y")}
        data-card-id={card.id}
        data-regen-status={card.regen?.status ?? ""}
        data-testid="card-front"
        ref={cardRef}
        {...handlers}
      >
        <CardFace actions={actions} card={card} stampRefs={stampsRef} />
      </Surface>
    </div>
  );
};

export const BackCard = ({ card }: { readonly card: Card }) => (
  <Surface
    aria-hidden="true"
    className={cn(SURFACE, "pointer-events-none translate-y-2 scale-[0.96] opacity-70")}
    data-testid="card-back"
    inert
  >
    <CardFace actions={null} card={card} />
  </Surface>
);

export interface Leaving {
  readonly card: Card;
  readonly direction: Exit | "fade";
  readonly offset: Point;
  readonly velocity: Point;
}

const MIN_SPEED = 1.4;

const target = (direction: Exit) => {
  const width = window.innerWidth * 1.3;
  if (direction === "left") {
    return { x: -width, y: 0 };
  }
  if (direction === "right") {
    return { x: width, y: 0 };
  }
  return { x: 0, y: -window.innerHeight * 1.2 };
};

/** At least a fling's speed, in the direction of the exit. */
const launch = (direction: Exit, velocity: Point): Point => {
  if (direction === "left") {
    return { x: Math.min(velocity.x, -MIN_SPEED), y: velocity.y };
  }
  if (direction === "right") {
    return { x: Math.max(velocity.x, MIN_SPEED), y: velocity.y };
  }
  return { x: velocity.x, y: Math.min(velocity.y, -MIN_SPEED) };
};

interface LeavingCardProps {
  readonly leaving: Leaving;
  readonly onDone: (id: string) => void;
  readonly reduced: boolean;
}

export const LeavingCard = ({ leaving, onDone, reduced }: LeavingCardProps) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const { card, direction, offset, velocity } = leaving;
  useEffect(() => {
    const element = ref.current;
    const done = () => {
      onDone(card.id);
    };
    // A backgrounded tab stops animation frames: never leave a card hanging over the deck.
    const fallback = window.setTimeout(done, 900);
    if (element === null || reduced || direction === "fade") {
      element?.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 160,
        easing: "ease-out",
        fill: "forwards",
      });
      const timer = window.setTimeout(done, 160);
      return () => {
        window.clearTimeout(timer);
        window.clearTimeout(fallback);
      };
    }
    const stop = runSpring({
      config: FLING,
      from: offset,
      onFrame: (point) => {
        element.style.transform = poseOf(point);
      },
      onRest: done,
      to: target(direction),
      velocity: launch(direction, velocity),
    });
    return () => {
      stop();
      window.clearTimeout(fallback);
    };
  }, [card.id, direction, offset, onDone, reduced, velocity]);
  return (
    <Surface
      aria-hidden="true"
      className={cn(SURFACE, "pointer-events-none z-10")}
      inert
      ref={ref}
      style={{ transform: poseOf(offset) }}
    >
      <CardFace actions={null} card={card} />
    </Surface>
  );
};
