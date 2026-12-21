"use client";
// All caught up: nothing waits in the queue. Ask for a batch, or look at what was skipped.
import { CheckCheckIcon } from "lucide-react";
import { Button } from "@/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/ui/empty";

interface DeckEmptyProps {
  readonly onBatch: () => void;
  readonly onSkipped: () => void;
}

export const DeckEmpty = ({ onBatch, onSkipped }: DeckEmptyProps) => (
  <Empty data-testid="deck-empty">
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <CheckCheckIcon />
      </EmptyMedia>
      <EmptyTitle>All caught up</EmptyTitle>
      <EmptyDescription>Nothing new to review.</EmptyDescription>
    </EmptyHeader>
    <EmptyContent className="flex-row justify-center">
      <Button onClick={onBatch}>Request a batch</Button>
      <Button onClick={onSkipped} variant="outline">
        View skipped
      </Button>
    </EmptyContent>
  </Empty>
);
