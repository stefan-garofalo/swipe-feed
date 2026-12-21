"use client";
// Requests to the agent. "What should change?" sends a card (or a whole thread) back for regeneration with guidance and
// reference images; the card stays in the deck with its live state until the revision lands. "New batch" asks for a
// number of new drafts about a topic.
import { MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Card } from "@/entities/feed";
import { Panel, useLastDefined } from "@/modules/overlay";
import { Button } from "@/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/ui/field";
import { Spinner } from "@/ui/spinner";
import { Textarea } from "@/ui/textarea";
import { ReferenceImages, useReferenceImages } from "./reference-images";
import type { Upload } from "./reference-images";

export interface RegenerateRequest {
  readonly card: Card;
  readonly key: string;
  /** The earlier guidance, kept when trying again. */
  readonly note: string;
}

interface RegenerateSheetProps {
  readonly onClose: () => void;
  readonly onSubmit: (card: Card, note: string, images: readonly string[]) => Promise<boolean>;
  readonly request: RegenerateRequest | null;
  readonly upload: Upload;
}

interface SubmitProps {
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly label: string;
  readonly onPress: () => void;
  readonly testId: string;
}

const Submit = ({ busy, disabled, label, onPress, testId }: SubmitProps) => (
  <Button
    className="h-12 text-base"
    data-testid={testId}
    disabled={disabled || busy}
    onClick={onPress}
    size="lg"
  >
    {busy && <Spinner data-icon="inline-start" />}
    {label}
  </Button>
);

/** Focus a field once the sheet has settled (focusing during the slide-in fights the drawer). */
const useSettledFocus = () => {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      ref.current?.focus({ preventScroll: true });
    }, 320);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);
  return ref;
};

const RegenerateForm = ({
  onClose,
  onSubmit,
  open,
  request,
  upload,
}: Omit<RegenerateSheetProps, "request"> & {
  readonly open: boolean;
  readonly request: RegenerateRequest;
}) => {
  const [note, setNote] = useState(request.note);
  const [busy, setBusy] = useState(false);
  const images = useReferenceImages(upload);
  const box = useSettledFocus();
  const empty = note.trim() === "" && images.keys.length === 0;
  const submit = async () => {
    setBusy(true);
    if (!(await onSubmit(request.card, note.trim(), images.keys))) {
      setBusy(false);
    }
  };
  return (
    <Panel
      description="Tell your agent what to change; the card comes back revised"
      footer={
        <Submit
          busy={busy}
          disabled={empty || images.busy}
          label="Send back for regeneration"
          onPress={() => {
            void submit();
          }}
          testId="regenerate-submit"
        />
      }
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      testId="regenerate-sheet"
      title="What should change?"
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel className="sr-only" htmlFor="regenerate-note">
            Guidance
          </FieldLabel>
          <Textarea
            autoCapitalize="sentences"
            className="min-h-32"
            data-testid="regenerate-note"
            id="regenerate-note"
            onChange={(event) => {
              setNote(event.target.value);
            }}
            placeholder={
              request.card.thread
                ? "What should change across the thread?"
                : "e.g. make it a before/after diagram, shorter title, light background"
            }
            ref={box}
            spellCheck
            value={note}
          />
        </Field>
        <Field>
          <FieldLabel>Reference images</FieldLabel>
          <ReferenceImages images={images} />
        </Field>
      </FieldGroup>
    </Panel>
  );
};

export const RegenerateSheet = ({ request, ...props }: RegenerateSheetProps) => {
  const shown = useLastDefined(request);
  return shown === null ? null : (
    <RegenerateForm {...props} key={shown.key} open={request !== null} request={shown} />
  );
};

export interface BatchInput {
  readonly count: number;
  readonly images: readonly string[];
  readonly text: string;
}

interface BatchSheetProps {
  readonly onClose: () => void;
  readonly onSubmit: (input: BatchInput) => Promise<boolean>;
  /** A new key per opening, or null when closed. */
  readonly openKey: string | null;
  readonly upload: Upload;
}

/** 1 to 10 one by one, then by fives up to 40. */
const stepCount = (count: number, direction: -1 | 1) =>
  direction > 0
    ? Math.min(40, count + (count >= 10 ? 5 : 1))
    : Math.max(1, count - (count > 10 ? 5 : 1));

const BatchForm = ({
  onClose,
  onSubmit,
  open,
  upload,
}: Omit<BatchSheetProps, "openKey"> & { readonly open: boolean }) => {
  const [text, setText] = useState("");
  const [count, setCount] = useState(10);
  const [busy, setBusy] = useState(false);
  const images = useReferenceImages(upload);
  const submit = async () => {
    setBusy(true);
    if (!(await onSubmit({ count, images: images.keys, text: text.trim() }))) {
      setBusy(false);
    }
  };
  return (
    <Panel
      description="Ask your agent for new drafts"
      footer={
        <Submit
          busy={busy}
          disabled={images.busy}
          label="Send to your agent"
          onPress={() => {
            void submit();
          }}
          testId="batch-submit"
        />
      }
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      testId="batch-sheet"
      title="New batch"
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel className="sr-only" htmlFor="batch-topic">
            Topic
          </FieldLabel>
          <Textarea
            autoCapitalize="sentences"
            className="min-h-28"
            data-testid="batch-topic"
            id="batch-topic"
            onChange={(event) => {
              setText(event.target.value);
            }}
            placeholder="What should the ideas be about? Leave blank to let your agent pick."
            spellCheck
            value={text}
          />
        </Field>
        <Field>
          <FieldLabel>Reference images</FieldLabel>
          <ReferenceImages images={images} />
        </Field>
        <Field orientation="horizontal">
          <FieldLabel>Drafts</FieldLabel>
          <div className="flex items-center gap-3">
            <Button
              aria-label="Fewer"
              className="size-11 rounded-full"
              data-testid="batch-fewer"
              disabled={count <= 1}
              onClick={() => {
                setCount(stepCount(count, -1));
              }}
              size="icon-lg"
              variant="outline"
            >
              <MinusIcon />
            </Button>
            <output
              className="w-8 text-center text-lg font-semibold tabular-nums"
              data-testid="batch-count"
            >
              {count}
            </output>
            <Button
              aria-label="More"
              className="size-11 rounded-full"
              data-testid="batch-more"
              disabled={count >= 40}
              onClick={() => {
                setCount(stepCount(count, 1));
              }}
              size="icon-lg"
              variant="outline"
            >
              <PlusIcon />
            </Button>
          </div>
        </Field>
        <FieldDescription>
          Your agent drafts them; they land in the feed as they are ready.
        </FieldDescription>
      </FieldGroup>
    </Panel>
  );
};

export const BatchSheet = ({ openKey, ...props }: BatchSheetProps) => {
  const shown = useLastDefined(openKey);
  return shown === null ? null : <BatchForm {...props} key={shown} open={openKey !== null} />;
};
