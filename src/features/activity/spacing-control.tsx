"use client";
// The gap between scheduled posts: a stepper that saves 700 ms after the last tap, so stepping from 2 h 30 min to 1 h
// 30 min is one request.
import { MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SPACING_MAX, SPACING_MIN, stepSpacing } from "@/entities/settings";
import { formatMinutes } from "@/modules/time";
import { Button } from "@/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@/ui/item";

const SAVE_AFTER_MS = 700;

interface SpacingControlProps {
  /** Save the gap; answers the stored value, or null when it failed. */
  readonly onSave: (spacingMin: number) => Promise<number | null>;
  readonly spacingMin: number;
  /** "Schedule picks hot hours, 15:00–19:00 Rome". */
  readonly windowLine: string;
}

export const SpacingControl = ({ onSave, spacingMin, windowLine }: SpacingControlProps) => {
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );
  const value = draft ?? spacingMin;
  const save = async (next: number) => {
    await onSave(next);
    setDraft((current) => (current === next ? null : current));
  };
  const step = (direction: -1 | 1) => {
    const next = stepSpacing(value, direction);
    setDraft(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void save(next);
    }, SAVE_AFTER_MS);
  };
  return (
    <Item size="sm" variant="muted">
      <ItemContent>
        <ItemTitle>Gap between posts</ItemTitle>
        <ItemDescription>{windowLine}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          aria-label="Shorter gap"
          className="size-11 rounded-full"
          data-testid="spacing-less"
          disabled={value <= SPACING_MIN}
          onClick={() => {
            step(-1);
          }}
          size="icon-lg"
          variant="outline"
        >
          <MinusIcon />
        </Button>
        <output
          className="min-w-20 text-center text-sm font-medium tabular-nums"
          data-testid="spacing-value"
        >
          {formatMinutes(value)}
        </output>
        <Button
          aria-label="Longer gap"
          className="size-11 rounded-full"
          data-testid="spacing-more"
          disabled={value >= SPACING_MAX}
          onClick={() => {
            step(1);
          }}
          size="icon-lg"
          variant="outline"
        >
          <PlusIcon />
        </Button>
      </ItemActions>
    </Item>
  );
};
