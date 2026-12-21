"use client";
// Desktop arrow keys: ← skip, → post, ↑ later, ↓ needs edits. Ignored while typing, with a modifier held, or on key
// repeat.
import { useEffect, useEffectEvent } from "react";

export type DeckKey = "edit" | "left" | "right" | "up";

const KEYS = new Map<string, DeckKey>([
  ["ArrowDown", "edit"],
  ["ArrowLeft", "left"],
  ["ArrowRight", "right"],
  ["ArrowUp", "up"],
]);

const typing = (element: Element | null) =>
  element instanceof HTMLElement &&
  (element.isContentEditable || /^(?:INPUT|SELECT|TEXTAREA)$/u.test(element.tagName));

interface DeckKeysOptions {
  readonly enabled: boolean;
  readonly onKey: (key: DeckKey) => void;
}

export const useDeckKeys = ({ enabled, onKey }: DeckKeysOptions) => {
  const handle = useEffectEvent((key: DeckKey, event: KeyboardEvent) => {
    if (enabled) {
      event.preventDefault();
      onKey(key);
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const key = KEYS.get(event.key);
      if (
        key === undefined ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.repeat ||
        typing(document.activeElement)
      ) {
        return;
      }
      handle(key, event);
    };
    document.addEventListener("keydown", listener);
    return () => {
      document.removeEventListener("keydown", listener);
    };
  }, []);
};
