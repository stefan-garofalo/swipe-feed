"use client";
// The thumb bar under the deck: Skip, Later, Needs edits, Post. 56 px targets, above the home indicator, with the
// keyboard shortcut in each tooltip on desktop.
import { CheckIcon, ClockIcon, PencilIcon, XIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Button } from "@/ui/button";
import { Kbd } from "@/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";
import { cn } from "@/ui/utils";
import type { Exit } from "./use-swipe";

type Press = Exit | "edit";

interface BarAction {
  readonly icon: LucideIcon;
  readonly key: string;
  readonly label: string;
  readonly press: Press;
  readonly testId: string;
  readonly variant: "default" | "destructive" | "secondary";
}

const ACTIONS: readonly BarAction[] = [
  {
    icon: XIcon,
    key: "←",
    label: "Skip",
    press: "left",
    testId: "action-skip",
    variant: "destructive",
  },
  {
    icon: ClockIcon,
    key: "↑",
    label: "Later",
    press: "up",
    testId: "action-later",
    variant: "secondary",
  },
  {
    icon: PencilIcon,
    key: "↓",
    label: "Needs edits",
    press: "edit",
    testId: "action-edit",
    variant: "secondary",
  },
  {
    icon: CheckIcon,
    key: "→",
    label: "Post",
    press: "right",
    testId: "action-post",
    variant: "default",
  },
];

interface ActionBarProps {
  readonly disabled: boolean;
  readonly onPress: (press: Press) => void;
}

export const ActionBar = ({ disabled, onPress }: ActionBarProps) => (
  <nav
    aria-label="Decide"
    className={cn(
      "flex shrink-0 items-center justify-center gap-5 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))]",
      disabled && "invisible",
    )}
    data-testid="action-bar"
  >
    {ACTIONS.map(({ icon: Icon, key, label, press, testId, variant }) => (
      <Tooltip key={testId}>
        <TooltipTrigger asChild>
          <Button
            aria-label={label}
            className={cn(
              "rounded-full shadow-sm active:scale-95 motion-reduce:active:scale-100 [&_svg:not([class*='size-'])]:size-6",
              press === "right" || press === "left" ? "size-16" : "size-14",
            )}
            data-testid={testId}
            disabled={disabled}
            onClick={() => {
              onPress(press);
            }}
            size="icon-lg"
            variant={variant}
          >
            <Icon />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="hidden pointer-fine:flex">
          {label} <Kbd>{key}</Kbd>
        </TooltipContent>
      </Tooltip>
    ))}
  </nav>
);
