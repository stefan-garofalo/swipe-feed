"use client";
// The actions that fit where a card or request is now. In the queue or out for regeneration: approve (post or
// schedule), regenerate, skip, or bring it to the front of the deck. Scheduled or posting soon: a new time, or back to
// the drafts. Failed: retry or back to drafts. Skipped: restore. Posted: view it on X. Threads and batches get theirs.
import { quoteUrl } from "@convex/lib/text";
import {
  CalendarClockIcon,
  CheckIcon,
  LinkIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import type { Card, Detail, DetailItem } from "@/entities/feed";
import { hasQuotePayload } from "@/entities/feed";
import { fromLocalInput, nextHourInput } from "@/modules/time";
import { Button } from "@/ui/button";
import { Field, FieldLabel } from "@/ui/field";
import { Input } from "@/ui/input";
import { Spinner } from "@/ui/spinner";

export interface DetailHandlers {
  readonly onCancelRegen: (card: Card) => void;
  readonly onCancelRequest: (requestId: string) => void;
  /** Failed quote post → awaiting_owner, then open the hand-off sheet. */
  readonly onHandoff: (requestId: string) => void;
  /** Record a failed quote as posted with its X status URL; true when saved. */
  readonly onMarkPosted: (requestId: string, tweetUrl: string) => Promise<boolean>;
  readonly onOpenHandoff: (requestId: string) => void;
  readonly onOpenInFeed: (card: Card) => void;
  readonly onOpenThread: (thread: Card) => void;
  readonly onPost: (card: Card) => void;
  readonly onRegenerate: (card: Card, note: string) => void;
  /** Move a waiting post to a new time; true when it moved. */
  readonly onReschedule: (requestId: string, at: string) => Promise<boolean>;
  readonly onRestore: (card: Card) => void;
  readonly onRetry: (requestId: string) => void;
  readonly onSkip: (card: Card) => void;
  /** Take the decision back: the card is a draft in the queue again. */
  readonly onUndo: (card: Card) => void;
}

interface ActionProps {
  readonly children: ReactNode;
  readonly onPress: () => void;
  readonly testId: string;
  readonly variant?: "default" | "destructive" | "outline" | "secondary";
}

const Action = ({ children, onPress, testId, variant = "secondary" }: ActionProps) => (
  <Button className="h-11" data-testid={testId} onClick={onPress} variant={variant}>
    {children}
  </Button>
);

const Reschedule = ({
  handlers,
  requestId,
}: {
  readonly handlers: DetailHandlers;
  readonly requestId: string;
}) => {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(nextHourInput);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <Action
        onPress={() => {
          setOpen(true);
        }}
        testId="detail-reschedule"
      >
        <CalendarClockIcon data-icon="inline-start" />
        Pick a new time
      </Action>
    );
  }
  const picked = fromLocalInput(at);
  return (
    <Field>
      <FieldLabel htmlFor="detail-reschedule-at">New time</FieldLabel>
      <div className="flex gap-2">
        <Input
          className="h-11 flex-1"
          data-testid="detail-reschedule-at"
          id="detail-reschedule-at"
          onChange={(event) => {
            setAt(event.target.value);
          }}
          type="datetime-local"
          value={at}
        />
        <Button
          className="h-11"
          data-testid="detail-reschedule-save"
          disabled={picked === null || busy}
          onClick={() => {
            if (picked === null) {
              return;
            }
            setBusy(true);
            const save = async () => {
              if (await handlers.onReschedule(requestId, picked)) {
                setOpen(false);
              }
              setBusy(false);
            };
            void save();
          }}
        >
          {busy && <Spinner data-icon="inline-start" />}
          Save
        </Button>
      </div>
    </Field>
  );
};

/** Paste the X status URL for a quote already posted by hand (failed 403 path). */
const MarkPosted = ({
  handlers,
  requestId,
}: {
  readonly handlers: DetailHandlers;
  readonly requestId: string;
}) => {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const trimmed = url.trim();
  const linkOk = trimmed !== "" && quoteUrl(trimmed) !== null;
  if (!open) {
    return (
      <Action
        onPress={() => {
          setOpen(true);
        }}
        testId="detail-mark-posted"
        variant="default"
      >
        <LinkIcon data-icon="inline-start" />
        Mark as posted…
      </Action>
    );
  }
  return (
    <Field>
      <FieldLabel htmlFor="detail-mark-posted-url">Your post on X</FieldLabel>
      <div className="flex flex-col gap-2">
        <Input
          className="h-11"
          data-testid="detail-mark-posted-url"
          id="detail-mark-posted-url"
          onChange={(event) => {
            setUrl(event.target.value);
          }}
          placeholder="x.com/you/status/…"
          type="url"
          value={url}
        />
        <Button
          className="h-11"
          data-testid="detail-mark-posted-save"
          disabled={!linkOk || busy}
          onClick={() => {
            setBusy(true);
            const save = async () => {
              if (await handlers.onMarkPosted(requestId, trimmed)) {
                setOpen(false);
              }
              setBusy(false);
            };
            void save();
          }}
        >
          {busy && <Spinner data-icon="inline-start" />}
          Mark as posted
        </Button>
      </div>
    </Field>
  );
};

const draftActions = (item: DetailItem, guidance: string, handlers: DetailHandlers) => (
  <>
    <Action
      onPress={() => {
        handlers.onPost(item);
      }}
      testId="detail-post"
      variant="default"
    >
      <CheckIcon data-icon="inline-start" />
      Post or schedule
    </Action>
    <Action
      onPress={() => {
        handlers.onRegenerate(item, guidance);
      }}
      testId="detail-regenerate"
    >
      <RefreshCwIcon data-icon="inline-start" />
      {item.where === "edit" ? "Change guidance" : "Regenerate"}
    </Action>
    {item.where === "edit" && (
      <Action
        onPress={() => {
          handlers.onCancelRegen(item);
        }}
        testId="detail-cancel-regen"
      >
        <Undo2Icon data-icon="inline-start" />
        Cancel regeneration
      </Action>
    )}
    <Action
      onPress={() => {
        handlers.onSkip(item);
      }}
      testId="detail-skip"
      variant="destructive"
    >
      <XIcon data-icon="inline-start" />
      Skip
    </Action>
  </>
);

const itemActions = (
  detail: Detail,
  item: DetailItem,
  guidance: string,
  handlers: DetailHandlers,
) => {
  const { request } = detail;
  const { where } = item;
  const quoteWaiting = where === "awaiting_owner" && request !== null;
  const failedQuote = where === "failed" && request !== null && hasQuotePayload(request.payload);
  return (
    <>
      {(where === "queue" || where === "edit") && draftActions(item, guidance, handlers)}
      {(where === "scheduled" || where === "queued") && request !== null && (
        <Reschedule handlers={handlers} requestId={request.id} />
      )}
      {quoteWaiting && (
        <Action
          onPress={() => {
            handlers.onOpenHandoff(request.id);
          }}
          testId="detail-open-handoff"
          variant="default"
        >
          <CheckIcon data-icon="inline-start" />
          Post the quote in X
        </Action>
      )}
      {failedQuote && (
        <>
          <MarkPosted handlers={handlers} requestId={request.id} />
          <Action
            onPress={() => {
              handlers.onHandoff(request.id);
            }}
            testId="detail-handoff"
          >
            <CheckIcon data-icon="inline-start" />
            Hand off to post in X
          </Action>
        </>
      )}
      {where === "failed" && request !== null && !failedQuote && (
        <Action
          onPress={() => {
            handlers.onRetry(request.id);
          }}
          testId="detail-retry"
          variant="default"
        >
          <RotateCcwIcon data-icon="inline-start" />
          Retry
        </Action>
      )}
      {(where === "scheduled" ||
        where === "queued" ||
        where === "failed" ||
        where === "awaiting_owner") && (
        <Action
          onPress={() => {
            handlers.onUndo(item);
          }}
          testId="detail-undo"
        >
          <Undo2Icon data-icon="inline-start" />
          Back to drafts to edit or reschedule
        </Action>
      )}
      {(where === "skipped" || where === "pass") && (
        <Action
          onPress={() => {
            handlers.onRestore(item);
          }}
          testId="detail-restore"
          variant="default"
        >
          <RotateCcwIcon data-icon="inline-start" />
          Restore to the feed
        </Action>
      )}
    </>
  );
};

const otherActions = (detail: Detail, handlers: DetailHandlers) => {
  const { request, thread } = detail;
  return (
    <>
      {thread?.status === "draft" && (
        <Action
          onPress={() => {
            handlers.onOpenThread(thread);
          }}
          testId="detail-open-thread"
          variant="default"
        >
          Open thread
        </Action>
      )}
      {request?.status === "failed" && (
        <Action
          onPress={() => {
            handlers.onRetry(request.id);
          }}
          testId="detail-retry"
          variant="default"
        >
          Retry
        </Action>
      )}
    </>
  );
};

interface DetailActionsProps {
  readonly detail: Detail;
  /** The guidance of the card's edit request, kept when regenerating again. */
  readonly guidance: string;
  readonly handlers: DetailHandlers;
}

export const DetailActions = ({ detail, guidance, handlers }: DetailActionsProps) => (
  <div className="flex flex-col gap-2" data-testid="detail-actions">
    {detail.item === null
      ? otherActions(detail, handlers)
      : itemActions(detail, detail.item, guidance, handlers)}
  </div>
);
