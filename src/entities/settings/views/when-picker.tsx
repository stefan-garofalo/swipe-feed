"use client";
// When a post or thread goes out: the next free hot-hours slot (Schedule, the default), a picked time, or now. The line
// under the choice says what that means: the slot and the plan, the undo hold, or whether a picked time is inside hot
// hours.
import { Field, FieldDescription, FieldLabel } from "@/ui/field";
import { Input } from "@/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/ui/toggle-group";
import { nextHourInput, fromLocalInput } from "@/modules/time";
import { slotLine } from "../model";
import type { Schedule } from "../model";

export type WhenChoice = "at" | "auto" | "now";

const CHOICES: readonly { readonly label: string; readonly value: WhenChoice }[] = [
  { label: "Schedule", value: "auto" },
  { label: "Pick time", value: "at" },
  { label: "Now", value: "now" },
];

const isChoice = (value: string): value is WhenChoice =>
  value === "at" || value === "auto" || value === "now";

interface WhenPickerProps {
  /** The picked time as a `datetime-local` value. */
  readonly at: string;
  readonly onAt: (value: string) => void;
  readonly onWhen: (when: WhenChoice) => void;
  readonly schedule: Schedule;
  /** The next free slot (ISO), or null while it loads. */
  readonly slot: string | null;
  readonly testId: string;
  readonly when: WhenChoice;
}

export const WhenPicker = ({ at, onAt, onWhen, schedule, slot, testId, when }: WhenPickerProps) => {
  const line = slotLine(schedule, when, slot, fromLocalInput(at));
  return (
    <Field data-testid={testId}>
      <FieldLabel className="sr-only">When</FieldLabel>
      <ToggleGroup
        aria-label="When"
        className="w-full"
        onValueChange={(value) => {
          if (isChoice(value)) {
            onWhen(value);
            if (value === "at" && at === "") {
              onAt(nextHourInput());
            }
          }
        }}
        spacing={0}
        type="single"
        value={when}
        variant="outline"
      >
        {CHOICES.map((choice) => (
          <ToggleGroupItem
            className="h-11 flex-1"
            data-testid={`${testId}-${choice.value}`}
            key={choice.value}
            value={choice.value}
          >
            {choice.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {when === "at" && (
        <Input
          aria-label="Post time"
          className="h-11"
          data-testid={`${testId}-time`}
          onChange={(event) => {
            onAt(event.target.value);
          }}
          type="datetime-local"
          value={at}
        />
      )}
      {line.text !== "" && (
        <FieldDescription
          className={line.warn ? "text-destructive" : undefined}
          data-testid={`${testId}-slot`}
        >
          {line.text}
        </FieldDescription>
      )}
    </Field>
  );
};
