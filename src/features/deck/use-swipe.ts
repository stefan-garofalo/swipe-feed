"use client";
// The front card's drag: a touch or pen drag left or right (skip / post), or up when it starts on the media (Later).
// The card follows the finger and tilts with it; past the decision distance the stamp is fully shown and a haptic tick
// marks it. On release the finger's velocity counts: a quick flick commits from a shorter distance, a slow drag that
// falls short springs back with the speed it had. Every frame is written to the element's style, never to React state.
// While its sheet is open the card waits nudged to the right; that is the wrapper's CSS, so it composes with the drag.
// Mouse drags are left alone (a click-drag selects text on desktop; the buttons and arrow keys decide there).
import { useEffect, useRef } from "react";
import { haptic } from "@/modules/device";
import { capturePointer, rubberBand, runSpring, SNAP, velocityTracker } from "@/modules/gestures";
import type { Point } from "@/modules/gestures";

export type Exit = "left" | "right" | "up";

export interface Release {
  readonly direction: Exit;
  readonly offset: Point;
  readonly velocity: Point;
}

type Axis = "none" | "up" | "x";

const DECIDE_PX = 70;
const LATER_PX = 80;
const FLICK_PX = 24;
const FLICK_SPEED = 0.45;
const SLOP_PX = 8;
const REST: Point = { x: 0, y: 0 };
const NO_DRAG = "button, a, input, textarea, select, [data-no-drag]";

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** The card's transform for an offset: it tilts with a horizontal drag, up to 18°. */
export const poseOf = (point: Point) =>
  `translate3d(${point.x}px, ${point.y}px, 0) rotate(${Math.max(-18, Math.min(18, point.x / 22))}deg)`;

const paintStamps = (stamps: HTMLElement | null, point: Point) => {
  if (stamps === null) {
    return;
  }
  for (const stamp of stamps.querySelectorAll<HTMLElement>("[data-stamp]")) {
    const side = stamp.dataset.stamp;
    let value = 0;
    if (side === "right") {
      value = point.x / DECIDE_PX;
    } else if (side === "left") {
      value = -point.x / DECIDE_PX;
    } else if (side === "up") {
      value = -point.y / LATER_PX;
    }
    stamp.style.opacity = String(clamp01(value));
  }
};

/** The drag's direction once it moved past the slop: sideways, up from the media (Later), or a scroll. */
const axisOf = (dx: number, dy: number, inMedia: boolean): Axis => {
  if (Math.abs(dx) > Math.abs(dy)) {
    return "x";
  }
  return inMedia && dy < 0 ? "up" : "none";
};

const decide = (axis: Axis, offset: Point, velocity: Point): Exit | null => {
  if (axis === "x") {
    if (offset.x > DECIDE_PX || (velocity.x > FLICK_SPEED && offset.x > FLICK_PX)) {
      return "right";
    }
    if (offset.x < -DECIDE_PX || (velocity.x < -FLICK_SPEED && offset.x < -FLICK_PX)) {
      return "left";
    }
    return null;
  }
  if (
    axis === "up" &&
    (offset.y < -LATER_PX || (velocity.y < -FLICK_SPEED && offset.y < -FLICK_PX))
  ) {
    return "up";
  }
  return null;
};

interface Drag {
  axis: Axis | null;
  inMedia: boolean;
  origin: Point;
  pointer: number;
  /** The decision distance was crossed (one haptic tick per crossing). */
  past: boolean;
}

interface SwipeOptions {
  /** Act on the swipe; false when the action was refused (the card springs back). */
  readonly onCommit: (release: Release) => boolean;
  readonly onDragChange: (dragging: boolean) => void;
  readonly reduced: boolean;
}

export const useSwipe = ({ onCommit, onDragChange, reduced }: SwipeOptions) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const stampsRef = useRef<HTMLDivElement | null>(null);
  const position = useRef<Point>(REST);
  const drag = useRef<Drag | null>(null);
  const stopSpring = useRef<(() => void) | null>(null);
  const tracker = useRef(velocityTracker()).current;

  const paint = (point: Point) => {
    position.current = point;
    const card = cardRef.current;
    if (card !== null) {
      card.style.transform = point.x === 0 && point.y === 0 ? "" : poseOf(point);
    }
    paintStamps(stampsRef.current, point);
  };

  const springTo = (to: Point, velocity: Point) => {
    stopSpring.current?.();
    if (reduced) {
      paint(to);
      return;
    }
    stopSpring.current = runSpring({
      config: SNAP,
      from: position.current,
      onFrame: paint,
      to,
      velocity,
    });
  };

  useEffect(
    () => () => {
      stopSpring.current?.();
    },
    [],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (event.pointerType === "mouse" || target === null || target.closest(NO_DRAG) !== null) {
      return;
    }
    stopSpring.current?.();
    tracker.reset();
    tracker.add(event.clientX, event.clientY, event.timeStamp);
    drag.current = {
      axis: null,
      inMedia: target.closest("[data-swipe-media]") !== null,
      origin: { x: event.clientX - position.current.x, y: event.clientY - position.current.y },
      past: false,
      pointer: event.pointerId,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const { current } = drag;
    if (current?.pointer !== event.pointerId) {
      return;
    }
    const dx = event.clientX - current.origin.x;
    const dy = event.clientY - current.origin.y;
    tracker.add(event.clientX, event.clientY, event.timeStamp);
    if (current.axis === null) {
      if (Math.hypot(dx, dy) < SLOP_PX) {
        return;
      }
      current.axis = axisOf(dx, dy, current.inMedia);
      if (current.axis === "none") {
        return;
      }
      capturePointer(event.currentTarget, event.pointerId);
      onDragChange(true);
    }
    if (current.axis === "none") {
      return;
    }
    const point =
      current.axis === "x"
        ? { x: dx, y: rubberBand(dy, 60) }
        : { x: rubberBand(dx, 40), y: dy < 0 ? dy : rubberBand(dy, 40) };
    const past = current.axis === "x" ? Math.abs(point.x) > DECIDE_PX : point.y < -LATER_PX;
    if (past !== current.past) {
      current.past = past;
      if (past) {
        haptic("light");
      }
    }
    paint(point);
  };

  const finish = (event: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const { current } = drag;
    if (current?.pointer !== event.pointerId) {
      return;
    }
    drag.current = null;
    if (current.axis === null || current.axis === "none") {
      return;
    }
    onDragChange(false);
    const velocity = tracker.velocity();
    const direction = cancelled ? null : decide(current.axis, position.current, velocity);
    if (direction === null) {
      springTo(REST, velocity);
      return;
    }
    const accepted = onCommit({ direction, offset: position.current, velocity });
    if (accepted) {
      haptic("commit");
    }
    // A right swipe opens the card's sheet: the card settles into its waiting place (the wrapper's nudge). A refused
    // swipe springs back. Otherwise the card stays where it was let go, and the deck flies it out from there.
    if (!accepted || direction === "right") {
      springTo(REST, velocity);
    }
  };

  return {
    cardRef,
    handlers: {
      onPointerCancel: (event: React.PointerEvent<HTMLDivElement>) => {
        finish(event, true);
      },
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
        finish(event, false);
      },
    },
    stampsRef,
  };
};
