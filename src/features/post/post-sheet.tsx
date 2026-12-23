"use client";
// The post sheet: the caption (with the draft's caption options as chips), its X length, the notes, an optional quote
// link with a preview of the quoted post, and when it goes out. The button says exactly what will happen.
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { quoteUrl, xLength } from "@convex/lib/text";
import { captionOptions, NotesText, quoteHref } from "@/entities/feed";
import type { Card, PostInput } from "@/entities/feed";
import { WhenPicker } from "@/entities/settings";
import type { Schedule, WhenChoice } from "@/entities/settings";
import { Panel, useLastDefined } from "@/modules/overlay";
import { formatMoment, fromLocalInput } from "@/modules/time";
import { Button } from "@/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/ui/field";
import { Input } from "@/ui/input";
import { Spinner } from "@/ui/spinner";
import { Textarea } from "@/ui/textarea";
import { Toggle } from "@/ui/toggle";

export interface PostRequest {
  readonly caption: string;
  readonly card: Card;
  /** A new key per opening: the form starts fresh, and it is the post's idempotency key (a retried tap never queues
   * a second post). */
  readonly key: string;
}

export interface PostSheetProps {
  readonly captionMax: number;
  /** The next free hot-hours slot (ISO), or null when it could not be found. */
  readonly loadSlot: () => Promise<string | null>;
  readonly onClose: () => void;
  /** Queue the post; resolves true when it went through (the page closes the sheet and shows the toast). */
  readonly onSubmit: (input: PostInput) => Promise<boolean>;
  readonly request: PostRequest | null;
  readonly schedule: Schedule;
}

const QuotePreview = ({ card, link }: { readonly card: Card; readonly link: string }) => {
  const known = card.quote;
  const href = quoteUrl(link);
  if (known === null || link === "" || (!link.startsWith(known.url) && href !== quoteHref(card))) {
    return null;
  }
  return (
    <div
      className="flex flex-col gap-1 rounded-lg border p-3 text-sm"
      data-testid="post-quote-preview"
    >
      <span>
        <b>{known.name}</b> <span className="text-muted-foreground">@{known.handle}</span>
      </span>
      <p className="line-clamp-4 text-muted-foreground">{known.text}</p>
      {href !== null && (
        <Button asChild className="self-start" size="sm" variant="link">
          <a href={href} rel="noopener noreferrer" target="_blank">
            Open on X
            <ExternalLinkIcon data-icon="inline-end" />
          </a>
        </Button>
      )}
    </div>
  );
};

const submitLabel = (
  when: WhenChoice,
  at: string,
  slot: string | null,
  quote: boolean,
  timeZone: string,
) => {
  const kind = quote ? "quote post" : "post";
  const picked = fromLocalInput(at);
  if (when === "at" && picked !== null) {
    return `Schedule ${kind} for ${formatMoment(picked, timeZone)}`;
  }
  if (when === "auto") {
    return slot === null ? "Schedule" : `Schedule ${kind} for ${formatMoment(slot, timeZone)}`;
  }
  return quote ? "Quote post now" : "Post now";
};

interface PostFormProps extends Omit<PostSheetProps, "request"> {
  readonly open: boolean;
  readonly request: PostRequest;
}

const PostForm = ({
  captionMax,
  loadSlot,
  onClose,
  onSubmit,
  open,
  request,
  schedule,
}: PostFormProps) => {
  const { card } = request;
  const [caption, setCaption] = useState(request.caption);
  const [typed, setTyped] = useState(false);
  const [used, setUsed] = useState<ReadonlySet<string>>(new Set());
  const [link, setLink] = useState(card.quote?.url ?? "");
  const [when, setWhen] = useState<WhenChoice>("auto");
  const [at, setAt] = useState("");
  const [slot, setSlot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const captionRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let active = true;
    const find = async () => {
      const next = await loadSlot();
      if (active) {
        setSlot(next);
      }
    };
    void find();
    // An empty caption gets the keyboard once the sheet has settled.
    const timer =
      request.caption === ""
        ? window.setTimeout(() => {
            captionRef.current?.focus({ preventScroll: true });
          }, 320)
        : 0;
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [loadSlot, request.caption]);

  const text = caption.trim();
  const trimmedLink = link.trim();
  const linkOk = trimmedLink === "" || quoteUrl(trimmedLink) !== null;
  const length = xLength(text) + (linkOk && trimmedLink !== "" ? 24 : 0);
  const options = captionOptions(card.alts, card.caption);
  const notes = [card.numbers, card.source === "" ? "" : `Source: ${card.source}`]
    .filter((line) => line !== "")
    .join("\n");
  const ready =
    text !== "" &&
    length <= captionMax &&
    linkOk &&
    !(when === "at" && fromLocalInput(at) === null) &&
    !(when === "auto" && slot === null);

  /** A tap fills the box while it holds untouched text; once you have typed, it adds the option at the end. */
  const applyOption = (option: string) => {
    const next = text === "" || !typed ? option : `${text}\n\n${option}`;
    setCaption(next);
    setUsed(new Set(used).add(option));
    const box = captionRef.current;
    if (box !== null) {
      box.focus({ preventScroll: true });
      window.requestAnimationFrame(() => {
        box.setSelectionRange(next.length, next.length);
      });
    }
  };

  const submit = async () => {
    setBusy(true);
    const done = await onSubmit({
      caption: text,
      card,
      key: request.key,
      quoteUrl: trimmedLink === "" ? null : trimmedLink,
      scheduleAt: when === "at" ? fromLocalInput(at) : null,
      when,
    });
    if (!done) {
      setBusy(false);
    }
  };

  return (
    <Panel
      description="Write the caption and choose when it goes out"
      footer={
        <Button
          className="h-12 text-base"
          data-testid="post-submit"
          disabled={!ready || busy}
          onClick={() => {
            void submit();
          }}
          size="lg"
        >
          {busy && <Spinner data-icon="inline-start" />}
          {submitLabel(when, at, slot, trimmedLink !== "" && linkOk, schedule.timeZone)}
        </Button>
      }
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      testId="post-sheet"
      title="Post to X"
    >
      <FieldGroup className="gap-4">
        <Field data-invalid={length > captionMax}>
          <FieldLabel className="sr-only" htmlFor="post-caption">
            Caption
          </FieldLabel>
          <Textarea
            aria-invalid={length > captionMax}
            autoCapitalize="sentences"
            className="min-h-28"
            data-testid="post-caption"
            enterKeyHint="enter"
            id="post-caption"
            onChange={(event) => {
              setCaption(event.target.value);
              setTyped(true);
            }}
            placeholder="Write the caption"
            ref={captionRef}
            spellCheck
            value={caption}
          />
          <FieldDescription className="text-right tabular-nums" data-testid="post-count">
            {length} / {captionMax}
          </FieldDescription>
        </Field>
        {options.length > 0 && (
          <Field>
            <div className="flex flex-col gap-2">
              {options.map((option) => {
                const altIndex = card.alts.indexOf(option);
                const revised =
                  card.edited &&
                  altIndex !== -1 &&
                  (card.revision?.changedAlts.includes(altIndex) ?? false);
                return (
                  <Toggle
                    className="h-auto justify-start py-2 text-left whitespace-normal"
                    data-revised={revised ? "true" : undefined}
                    data-testid="post-option"
                    key={option}
                    onPressedChange={() => {
                      applyOption(option);
                    }}
                    pressed={used.has(option)}
                    variant="outline"
                  >
                    <span className="flex flex-col gap-1">
                      {revised ? (
                        <span className="text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                          Updated
                        </span>
                      ) : null}
                      {option}
                    </span>
                  </Toggle>
                );
              })}
            </div>
            <FieldDescription>
              Tap an option to use it. Once you have typed, a tap adds it at the end.
            </FieldDescription>
          </Field>
        )}
        {notes !== "" && (
          <Field>
            <FieldLabel>Notes</FieldLabel>
            <NotesText
              className="text-sm whitespace-pre-wrap text-muted-foreground"
              testId="post-notes"
              text={notes}
            />
          </Field>
        )}
        <Field data-invalid={!linkOk}>
          <FieldLabel htmlFor="post-quote">Quote post</FieldLabel>
          <Input
            aria-invalid={!linkOk}
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            data-testid="post-quote"
            id="post-quote"
            inputMode="url"
            onChange={(event) => {
              setLink(event.target.value);
            }}
            placeholder="Paste an X post link to quote it"
            spellCheck={false}
            type="url"
            value={link}
          />
          {!linkOk && <FieldError>The quote link must be an X post link</FieldError>}
          <QuotePreview card={card} link={trimmedLink} />
        </Field>
        <WhenPicker
          at={at}
          onAt={setAt}
          onWhen={setWhen}
          schedule={schedule}
          slot={slot}
          testId="post-when"
          when={when}
        />
      </FieldGroup>
    </Panel>
  );
};

export const PostSheet = ({ request, ...props }: PostSheetProps) => {
  const shown = useLastDefined(request);
  return shown === null ? null : (
    <PostForm {...props} key={shown.key} open={request !== null} request={shown} />
  );
};
