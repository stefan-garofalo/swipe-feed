"use client";
// After a skip, a small bar over the deck asks why. It never blocks: swiping goes on, and the field only takes the
// keyboard when tapped. Dismissing it skips the reason. On iOS the keyboard covers the layout viewport's bottom, so
// the bar lifts by the visual-viewport inset and caps its height to the visible band so Save / Not now stay on screen.
import { XIcon } from "lucide-react";
import type { Card } from "@/entities/feed";
import { useKeyboardFrame } from "@/modules/device";
import { Button } from "@/ui/button";
import { Card as Surface, CardContent, CardHeader, CardTitle, CardAction } from "@/ui/card";
import { ReasonForm } from "./reason-form";

interface RejectBarProps {
  readonly card: Card | null;
  readonly onDismiss: () => void;
  readonly onSave: (card: Card, reason: string) => Promise<boolean>;
}

export const RejectBar = ({ card, onDismiss, onSave }: RejectBarProps) => {
  const { inset, visibleHeight } = useKeyboardFrame();
  if (card === null) {
    return null;
  }
  // Leave a little air under the status bar; the field scrolls if the reason runs long.
  const maxHeight = visibleHeight > 0 ? Math.max(160, visibleHeight - 16) : undefined;
  return (
    <Surface
      className="absolute inset-x-3 z-20 gap-2 py-3 shadow-2xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-4"
      data-testid="reject-bar"
      size="sm"
      style={{
        bottom: `${inset + 8}px`,
        maxHeight: maxHeight === undefined ? undefined : `${maxHeight}px`,
      }}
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
