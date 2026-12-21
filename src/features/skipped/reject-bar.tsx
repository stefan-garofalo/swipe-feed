"use client";
// After a skip, a small bar over the deck asks why. It never blocks: swiping goes on, and the field only takes the
// keyboard when tapped. Dismissing it skips the reason.
import { XIcon } from "lucide-react";
import type { Card } from "@/entities/feed";
import { Button } from "@/ui/button";
import { Card as Surface, CardContent, CardHeader, CardTitle, CardAction } from "@/ui/card";
import { ReasonForm } from "./reason-form";

interface RejectBarProps {
  readonly card: Card | null;
  readonly onDismiss: () => void;
  readonly onSave: (card: Card, reason: string) => Promise<boolean>;
}

export const RejectBar = ({ card, onDismiss, onSave }: RejectBarProps) => {
  if (card === null) {
    return null;
  }
  return (
    <Surface
      className="absolute inset-x-3 bottom-2 z-20 gap-2 py-3 shadow-2xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-4"
      data-testid="reject-bar"
      size="sm"
    >
      <CardHeader>
        <CardTitle>
          Why skip? <span className="font-normal text-muted-foreground">optional</span>
        </CardTitle>
        <CardAction>
          <Button aria-label="Dismiss" onClick={onDismiss} size="icon-sm" variant="ghost">
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <ReasonForm
          initial=""
          key={card.id}
          label="Why skip?"
          onCancel={onDismiss}
          onSave={(reason) => onSave(card, reason)}
          saveLabel="Save reason"
          testId="reject-bar"
        />
      </CardContent>
    </Surface>
  );
};
