"use client";
// An optional reason for a skip (Skipped list add/edit): what was off about the idea, the visual or the caption. It
// stays open until the agent settles it. Action presses use pointerdown preventDefault so iOS does not blur the field
// (and drop the keyboard) before the tap lands — otherwise Save moves and the first press is swallowed. The post-skip
// sheet is `reject-bar.tsx` (full-screen, top actions).
import { useState } from "react";
import type { PointerEvent } from "react";
import { Button } from "@/ui/button";
import { Field, FieldLabel } from "@/ui/field";
import { Spinner } from "@/ui/spinner";
import { Textarea } from "@/ui/textarea";

interface ReasonFormProps {
  readonly autoFocus?: boolean;
  readonly initial: string;
  readonly label: string;
  readonly onCancel: () => void;
  readonly onSave: (reason: string) => Promise<boolean>;
  readonly saveLabel: string;
  readonly testId: string;
}

/** Keep focus in the field so the keyboard does not close and shift the bar under the finger. */
const holdFocus = (event: PointerEvent<HTMLButtonElement>) => {
  if (event.button === 0) {
    event.preventDefault();
  }
};

export const ReasonForm = ({
  autoFocus = false,
  initial,
  label,
  onCancel,
  onSave,
  saveLabel,
  testId,
}: ReasonFormProps) => {
  const [reason, setReason] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const text = reason.trim();
    if (text === "") {
      onCancel();
      return;
    }
    setBusy(true);
    if (!(await onSave(text))) {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      data-testid={`${testId}-form`}
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <Field>
        <FieldLabel className="sr-only" htmlFor={`${testId}-input`}>
          {label}
        </FieldLabel>
        <Textarea
          autoCapitalize="sentences"
          // The bar appears after a skip; it only takes the keyboard when the owner taps it.
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- only the inline row editor, opened by a tap, focuses
          autoFocus={autoFocus}
          // Grow a little, then scroll inside the field so Save / Not now stay on screen under the keyboard.
          className="max-h-28 min-h-16 overflow-y-auto"
          data-testid={`${testId}-input`}
          id={`${testId}-input`}
          onChange={(event) => {
            setReason(event.target.value);
          }}
          placeholder="Idea, visual, or caption: what was off?"
          rows={2}
          spellCheck
          value={reason}
        />
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel} onPointerDown={holdFocus} type="button" variant="ghost">
          Not now
        </Button>
        <Button
          data-testid={`${testId}-save`}
          disabled={busy}
          onPointerDown={holdFocus}
          type="submit"
        >
          {busy && <Spinner data-icon="inline-start" />}
          {saveLabel}
        </Button>
      </div>
    </form>
  );
};
