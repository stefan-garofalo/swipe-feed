"use client";
// How much of the layout viewport the on-screen keyboard covers. iOS (Safari and the home-screen app) leaves the
// layout viewport tall and shrinks only `visualViewport`; Android with interactive-widget=resizes-content usually
// shrinks both, so the inset stays 0. Used to keep bottom-pinned chrome above the keyboard without changing --app-h.
import { useSyncExternalStore } from "react";

export interface KeyboardFrame {
  /** Layout-viewport pixels covered from the bottom by the keyboard (0 when closed). */
  readonly inset: number;
  /** Visible height in CSS pixels (`visualViewport.height`, or `innerHeight` when missing). */
  readonly visibleHeight: number;
}

const CLOSED: KeyboardFrame = { inset: 0, visibleHeight: 0 };

/** Layout-viewport pixels covered from the bottom by the keyboard (0 when closed). */
export const keyboardInsetOf = (
  innerHeight: number,
  visual: Pick<VisualViewport, "height" | "offsetTop"> | null | undefined,
) => {
  if (visual === null || visual === undefined) {
    return 0;
  }
  return Math.max(0, Math.round(innerHeight - visual.height - visual.offsetTop));
};

export const keyboardFrameOf = (
  innerHeight: number,
  visual: Pick<VisualViewport, "height" | "offsetTop"> | null | undefined,
): KeyboardFrame => {
  if (visual === null || visual === undefined) {
    return { inset: 0, visibleHeight: innerHeight };
  }
  return {
    inset: keyboardInsetOf(innerHeight, visual),
    visibleHeight: Math.round(visual.height),
  };
};

const subscribe = (onChange: () => void) => {
  const visual = window.visualViewport;
  visual?.addEventListener("resize", onChange);
  visual?.addEventListener("scroll", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    visual?.removeEventListener("resize", onChange);
    visual?.removeEventListener("scroll", onChange);
    window.removeEventListener("resize", onChange);
  };
};

// useSyncExternalStore needs a stable snapshot reference when the values are unchanged.
let cached: KeyboardFrame = CLOSED;
const snapshot = () => {
  const next = keyboardFrameOf(window.innerHeight, window.visualViewport);
  if (next.inset === cached.inset && next.visibleHeight === cached.visibleHeight) {
    return cached;
  }
  cached = next;
  return cached;
};
const serverSnapshot = () => CLOSED;

export const useKeyboardFrame = () => useSyncExternalStore(subscribe, snapshot, serverSnapshot);
