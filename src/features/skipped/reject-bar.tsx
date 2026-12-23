"use client";
// After a skip, a full-screen sheet asks why. On phones it pins to the visual viewport (edge to edge above the iOS
// keyboard) with Cancel / Save in a sticky top bar so they stay tappable when the keyboard opens and iOS shifts
// `visualViewport.offsetTop`. Wide screens get a centered card over a dimmed backdrop.
import { useState } from "react";
import type { PointerEvent } from "react";
import type { Card } from "@/entities/feed";
import { useKeyboardFrame, useWide, visualViewportPinStyle } from "@/modules/device";
import { Button } from "@/ui/button";
import { Field, FieldLabel } from "@/ui/field";
import { Spinner } from "@/ui/spinner";
import { Textarea } from "@/ui/textarea";
import { cn } from "@/ui/utils";

interface RejectBarProps {
  readonly card: Card | null;
  readonly onDismiss: () => void;
  readonly onSave: (card: Card, reason: string) => Promise<boolean>;
}

/** Keep focus in the field so the keyboard does not close before the tap lands. */
const holdFocus = (event: PointerEvent<HTMLButtonElement>) => {
  if (event.button === 0) {
    event.preventDefault();
  }
};

const RejectForm = ({
  card,
  onDismiss,
  onSave,
  wide,
}: {
  readonly card: Card;
  readonly onDismiss: () => void;
  readonly onSave: (card: Card, reason: string) => Promise<boolean>;
  readonly wide: boolean;
}) => {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const text = reason.trim();
    if (text === "") {
      onDismiss();
      return;
    }
    setBusy(true);
    if (!(await onSave(card, text))) {
      setBusy(false);
    }
  };
  const cancel = (
    <Button
      className={wide ? undefined : "min-w-[4.5rem] justify-start"}
      onClick={onDismiss}
      onPointerDown={holdFocus}
      type="button"
      variant="ghost"
    >
      Not now
    </Button>
  );
  const submit = (
    <Button
      className={wide ? undefined : "min-w-[4.5rem] justify-end"}
      data-testid="reject-bar-save"
      disabled={busy}
      onPointerDown={holdFocus}
      type="submit"
    >
      {busy && <Spinner data-icon="inline-start" />}
      Save
    </Button>
  );
  return (
    <form
      className={cn("flex min-h-0 flex-1 flex-col", wide ? "gap-3" : "gap-0")}
      data-testid="reject-bar-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {wide ? (
        <>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-medium">Why skip?</h2>
              <p className="text-sm text-muted-foreground">optional</p>
            </div>
            <div className="flex gap-2">
              {cancel}
              {submit}
            </div>
          </div>
          <Field>
            <FieldLabel className="sr-only" htmlFor="reject-bar-input">
              Why skip?
            </FieldLabel>
            <Textarea
              autoCapitalize="sentences"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by a skip; owner types feedback right away
              autoFocus
              className="min-h-28"
              data-testid="reject-bar-input"
              id="reject-bar-input"
              onChange={(event) => {
                setReason(event.target.value);
              }}
              placeholder="Idea, visual, or caption: what was off?"
              rows={4}
              spellCheck
              value={reason}
            />
          </Field>
        </>
      ) : (
        <>
          {/* Sticky top chrome: stays in the visual band when the keyboard opens (native compose pattern). */}
          <header className="flex shrink-0 items-center gap-1 border-b border-border px-1 pb-2">
            {cancel}
            <h2 className="min-w-0 flex-1 truncate text-center text-sm font-medium">
              Why skip? <span className="font-normal text-muted-foreground">optional</span>
            </h2>
            {submit}
          </header>
          <Field className="flex min-h-0 flex-1 flex-col px-3 pt-3">
            <FieldLabel className="sr-only" htmlFor="reject-bar-input">
              Why skip?
            </FieldLabel>
            <Textarea
              autoCapitalize="sentences"
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by a skip; owner types feedback right away
              autoFocus
              className="min-h-0 flex-1 resize-none border-0 bg-transparent px-1 shadow-none field-sizing-fixed focus-visible:ring-0 dark:bg-transparent"
              data-testid="reject-bar-input"
              id="reject-bar-input"
              onChange={(event) => {
                setReason(event.target.value);
              }}
              placeholder="Idea, visual, or caption: what was off?"
              spellCheck
              value={reason}
            />
          </Field>
        </>
      )}
    </form>
  );
};

export const RejectBar = ({ card, onDismiss, onSave }: RejectBarProps) => {
  const frame = useKeyboardFrame();
  const wide = useWide();
  if (card === null) {
    return null;
  }
  // Pad under the status bar only when the visual viewport starts at the top of the layout viewport.
  const padTop = frame.offsetTop === 0;
  // Home indicator only when the keyboard is closed; with the keyboard open the visible band already ends above it.
  const padBottom = frame.inset === 0;
  if (wide) {
    return (
      <dialog
        className="fixed inset-0 z-50 m-0 flex h-full max-h-none w-full max-w-none items-center justify-center border-0 bg-background/80 p-4 motion-safe:animate-in motion-safe:fade-in-0 open:flex"
        data-testid="reject-bar"
        open
      >
        <div className="w-full max-w-md rounded-xl border border-border bg-card p-4 shadow-2xl">
          <RejectForm card={card} onDismiss={onDismiss} onSave={onSave} wide />
        </div>
      </dialog>
    );
  }
  return (
    <dialog
      className={cn(
        "z-50 m-0 flex max-h-none w-full max-w-none flex-col border-0 bg-background p-0 motion-safe:animate-in motion-safe:fade-in-0 open:flex",
        padTop && "pt-[env(safe-area-inset-top,0px)]",
        padBottom && "pb-[env(safe-area-inset-bottom,0px)]",
      )}
      data-offset-top={frame.offsetTop}
      data-testid="reject-bar"
      data-visible-height={frame.visibleHeight}
      open
      style={visualViewportPinStyle(frame)}
    >
      <RejectForm card={card} key={card.id} onDismiss={onDismiss} onSave={onSave} wide={false} />
    </dialog>
  );
};
