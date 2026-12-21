"use client";
// Capability checks from media queries (never user-agent sniffing). On the server every query answers false, so the
// first client render matches the HTML and the real value follows right after hydration.
import { useCallback, useSyncExternalStore } from "react";

const subscribeTo = (query: string) => (onChange: () => void) => {
  const list = window.matchMedia(query);
  list.addEventListener("change", onChange);
  return () => {
    list.removeEventListener("change", onChange);
  };
};

const serverSnapshot = () => false;

export const useMediaQuery = (query: string) => {
  const subscribe = useCallback((onChange: () => void) => subscribeTo(query)(onChange), [query]);
  const snapshot = useCallback(() => window.matchMedia(query).matches, [query]);
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
};

/** A desktop-width window: side panels instead of bottom drawers, the grid view, keyboard hints. */
export const useWide = () => useMediaQuery("(min-width: 900px)");

/** The user asked for less motion: no springs or travel, instant fades only. */
export const useReducedMotion = () => useMediaQuery("(prefers-reduced-motion: reduce)");

/** Running as an installed app (home-screen PWA), where the status bar and safe areas are ours to fill. */
export const useStandalone = () => useMediaQuery("(display-mode: standalone)");
