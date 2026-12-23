"use client";
// How much of the layout viewport the on-screen keyboard covers, and where the visible band sits. iOS (Safari and the
// home-screen app) leaves the layout viewport tall and shrinks only `visualViewport`; Android with
// interactive-widget=resizes-content usually shrinks both, so the inset stays 0. Pin overlays with `top` + `height`
// from this frame — never `bottom: inset` plus a visible-height cap (that double-counts `offsetTop` and leaves a
// black band when iOS scrolls the visual viewport).
import type { CSSProperties } from "react";
import { useSyncExternalStore } from "react";

export interface KeyboardFrame {
  /** Layout-viewport pixels covered from the bottom by the keyboard (0 when closed). */
  readonly inset: number;
  /** `visualViewport.offsetTop` — iOS often shifts this when focusing a field. */
  readonly offsetTop: number;
  /** Visible height in CSS pixels (`visualViewport.height`, or `innerHeight` when missing). */
  readonly visibleHeight: number;
}

const CLOSED: KeyboardFrame = { inset: 0, offsetTop: 0, visibleHeight: 0 };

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
    return { inset: 0, offsetTop: 0, visibleHeight: innerHeight };
  }
  return {
    inset: keyboardInsetOf(innerHeight, visual),
    offsetTop: Math.round(visual.offsetTop),
    visibleHeight: Math.round(visual.height),
  };
};

/**
 * Fill the visible viewport band with a fixed, full-screen sheet: every phone sheet takes its place from here. Use
 * only `top` + `height` — do not also apply `bottom` or a margin from `inset`. The band always starts at the top of
 * the screen, so the status bar is always cleared; the home indicator only while no keyboard covers it. Nothing may
 * reach below the layout viewport: iOS can make it shorter than the screen and paints no page content under it.
 */
export const visualViewportPinStyle = (frame: KeyboardFrame): CSSProperties => ({
  height: frame.visibleHeight > 0 ? frame.visibleHeight : "100dvh",
  left: 0,
  paddingBottom: frame.inset > 0 ? 0 : "env(safe-area-inset-bottom, 0px)",
  paddingTop: "env(safe-area-inset-top, 0px)",
  position: "fixed",
  right: 0,
  top: frame.offsetTop,
});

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
  if (
    next.inset === cached.inset &&
    next.offsetTop === cached.offsetTop &&
    next.visibleHeight === cached.visibleHeight
  ) {
    return cached;
  }
  cached = next;
  return cached;
};
const serverSnapshot = () => CLOSED;

export const useKeyboardFrame = () => useSyncExternalStore(subscribe, snapshot, serverSnapshot);
