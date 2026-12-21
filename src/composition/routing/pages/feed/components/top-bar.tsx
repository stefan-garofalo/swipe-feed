"use client";
// The feed's top bar, under the status bar: the title with how many cards wait, the health badges, and the way to
// every sheet (skipped, a new batch, Activity with its dot), plus the grid switch on wide screens and Connect X when
// posting needs it.
import { ActivityIcon, LayoutGridIcon, PlusIcon, RefreshCwIcon, RotateCcwIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/ui/tooltip";
import { cn } from "@/ui/utils";

interface IconActionProps {
  readonly children: ReactNode;
  readonly label: string;
  readonly onPress: () => void;
  readonly pressed?: boolean;
  readonly testId: string;
}

const IconAction = ({ children, label, onPress, pressed, testId }: IconActionProps) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <Button
        aria-label={label}
        aria-pressed={pressed}
        className="relative size-11 rounded-full"
        data-testid={testId}
        onClick={onPress}
        size="icon-lg"
        variant={pressed === true ? "secondary" : "ghost"}
      >
        {children}
      </Button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

export interface TopBarProps {
  readonly activityDot: "failed" | "none" | "open";
  /** Badges after the title (dry run, offline, the agent). */
  readonly badges: ReactNode;
  readonly connectX: { readonly label: string; readonly onPress: () => void } | null;
  /** Cards to review, and cards out for regeneration. */
  readonly count: { readonly ready: number; readonly rework: number };
  /** The grid switch (wide screens only). */
  readonly grid: { readonly on: boolean; readonly onToggle: () => void } | null;
  readonly onActivity: () => void;
  readonly onBatch: () => void;
  readonly onSkipped: () => void;
}

export const TopBar = ({
  activityDot,
  badges,
  connectX,
  count,
  grid,
  onActivity,
  onBatch,
  onSkipped,
}: TopBarProps) => (
  <header
    className="flex shrink-0 items-center gap-1 px-3 pt-[calc(env(safe-area-inset-top,0px)+0.25rem)] pb-1 select-none"
    data-testid="top-bar"
  >
    <h1 className="flex min-w-0 flex-1 items-center gap-2 text-xl font-semibold">
      Feed
      {count.ready > 0 && (
        <span
          className="shrink-0 text-sm font-normal text-muted-foreground tabular-nums"
          data-testid="count"
        >
          {count.ready}
        </span>
      )}
      {count.rework > 0 && (
        <Badge
          aria-label={`${count.rework} in rework`}
          className="shrink-0 tabular-nums"
          data-testid="rework-count"
          variant="secondary"
        >
          <RefreshCwIcon data-icon="inline-start" />
          {count.rework}
        </Badge>
      )}
      <span className="flex min-w-0 items-center overflow-hidden">{badges}</span>
    </h1>
    {connectX !== null && (
      <Button
        className="h-9 rounded-full"
        data-testid="connect-x"
        onClick={() => {
          connectX.onPress();
        }}
        size="sm"
      >
        {connectX.label}
      </Button>
    )}
    {grid !== null && (
      <IconAction
        label="Grid view"
        onPress={() => {
          grid.onToggle();
        }}
        pressed={grid.on}
        testId="toggle-grid"
      >
        <LayoutGridIcon />
      </IconAction>
    )}
    <IconAction label="Skipped" onPress={onSkipped} testId="open-skipped">
      <RotateCcwIcon />
    </IconAction>
    <IconAction label="Request a batch" onPress={onBatch} testId="open-batch">
      <PlusIcon />
    </IconAction>
    <IconAction label="Activity" onPress={onActivity} testId="open-activity">
      <ActivityIcon />
      {activityDot !== "none" && (
        <span
          aria-hidden="true"
          className={cn(
            "absolute top-2 right-2 size-2.5 rounded-full ring-2 ring-background",
            activityDot === "failed" ? "bg-destructive" : "bg-primary",
          )}
          data-testid="activity-dot"
          data-state={activityDot}
        />
      )}
    </IconAction>
  </header>
);
