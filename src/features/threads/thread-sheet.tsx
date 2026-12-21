"use client";
// The thread editor: one screen for the whole thread, every post's media and text in order. Text saves as you type,
// order changes at once. Add a text post or another piece from the feed, ask the agent to rework it, delete the thread
// (its pieces stay in the feed), and post or schedule all of it.
import { ArrowLeftIcon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { xLength } from "@convex/lib/text";
import { cardLine, cardThumb } from "@/entities/feed";
import type { Card, ThreadPartInput, ThreadPostInput } from "@/entities/feed";
import { WhenPicker } from "@/entities/settings";
import type { Schedule, WhenChoice } from "@/entities/settings";
import { Panel, useLastDefined } from "@/modules/overlay";
import { formatMoment, fromLocalInput } from "@/modules/time";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/ui/alert-dialog";
import { Button } from "@/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "@/ui/empty";
import { Input } from "@/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/ui/item";
import { Separator } from "@/ui/separator";
import { Spinner } from "@/ui/spinner";
import { ThreadPart } from "./thread-parts";
import type { DraftPart } from "./thread-parts";
import { useAutosave } from "./use-autosave";
import type { SaveState } from "./use-autosave";

export interface ThreadRequest {
  readonly card: Card;
  readonly key: string;
}

interface ThreadSheetProps {
  readonly captionMax: number;
  /** The live queue, for "Add a piece". */
  readonly cards: readonly Card[];
  readonly loadSlot: () => Promise<string | null>;
  readonly onAskAgent: (thread: Card) => void;
  readonly onClose: () => void;
  /** Post or schedule; `thread` is the card as posted (its edited posts and title). */
  readonly onPost: (input: ThreadPostInput, thread: Card) => Promise<boolean>;
  readonly onSave: (
    threadId: string,
    parts: readonly ThreadPartInput[],
    title: string,
  ) => Promise<boolean>;
  readonly onSplit: (threadId: string) => Promise<boolean>;
  readonly request: ThreadRequest | null;
  readonly schedule: Schedule;
}

const SAVE_LABELS = new Map<SaveState, string>([
  ["failed", "Not saved"],
  ["idle", ""],
  ["saved", "Saved"],
  ["saving", "Saving…"],
]);

let partSeq = 0;
const keyed = (part: Omit<DraftPart, "key">): DraftPart => {
  partSeq += 1;
  return { ...part, key: `part-${partSeq}` };
};

const textPart = (): DraftPart =>
  keyed({
    alts: [],
    aspect: null,
    itemId: null,
    itemTitle: "",
    kind: "text",
    media: null,
    num: null,
    numbers: "",
    source: "",
    text: "",
    thumb: null,
    url: null,
  });

const pieceOf = (card: Card): DraftPart =>
  keyed({
    alts: card.alts,
    aspect: card.aspect,
    itemId: card.id,
    itemTitle: card.title,
    kind: card.kind,
    media: card.media,
    num: card.num,
    numbers: card.numbers,
    source: card.source,
    text: card.caption,
    thumb: card.thumb,
    url: null,
  });

const inputsOf = (parts: readonly DraftPart[]) =>
  parts.map((part) => ({ itemId: part.itemId, text: part.text }));

interface Draft {
  readonly parts: readonly DraftPart[];
  readonly title: string;
}

const PiecePicker = ({
  cards,
  onBack,
  onPick,
}: {
  readonly cards: readonly Card[];
  readonly onBack: () => void;
  readonly onPick: (card: Card) => void;
}) => (
  <div className="flex flex-col gap-3" data-testid="thread-pick">
    <Button className="self-start" onClick={onBack} variant="ghost">
      <ArrowLeftIcon data-icon="inline-start" />
      Back to the thread
    </Button>
    {cards.length === 0 ? (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No other cards in the feed</EmptyTitle>
        </EmptyHeader>
      </Empty>
    ) : (
      <ItemGroup className="gap-2">
        {cards.map((card) => {
          const thumb = cardThumb(card);
          return (
            <Item key={card.id} size="sm" variant="outline">
              <ItemMedia variant="image">
                {thumb === null ? (
                  <span className="flex size-full items-center justify-center bg-muted">#</span>
                ) : (
                  <Image alt="" height={40} src={thumb} unoptimized width={40} />
                )}
              </ItemMedia>
              <ItemContent>
                <ItemTitle className="line-clamp-2">{cardLine(card)}</ItemTitle>
                <ItemDescription>#{card.num ?? ""}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button
                  onClick={() => {
                    onPick(card);
                  }}
                  size="sm"
                  variant="secondary"
                >
                  Add
                </Button>
              </ItemActions>
            </Item>
          );
        })}
      </ItemGroup>
    )}
  </div>
);

const postLabel = (
  when: WhenChoice,
  at: string,
  slot: string | null,
  total: number,
  timeZone: string,
) => {
  const picked = fromLocalInput(at);
  if (when === "at" && picked !== null) {
    return `Schedule ${total} posts for ${formatMoment(picked, timeZone)}`;
  }
  if (when === "auto") {
    return slot === null
      ? "Schedule"
      : `Schedule ${total} posts for ${formatMoment(slot, timeZone)}`;
  }
  return `Post thread now (${total})`;
};

const ThreadEditor = ({
  captionMax,
  cards,
  loadSlot,
  onAskAgent,
  onClose,
  onPost,
  onSave,
  onSplit,
  open,
  request,
  schedule,
}: Omit<ThreadSheetProps, "request"> & {
  readonly open: boolean;
  readonly request: ThreadRequest;
}) => {
  const { card } = request;
  const [draft, setDraft] = useState<Draft>(() => ({
    parts: card.parts.map((part) => keyed(part)),
    title: card.title,
  }));
  const [picking, setPicking] = useState(false);
  const [when, setWhen] = useState<WhenChoice>("auto");
  const [at, setAt] = useState("");
  const [slot, setSlot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmSplit, setConfirmSplit] = useState(false);
  const autosave = useAutosave((value: Draft) =>
    onSave(
      card.threadId,
      inputsOf(value.parts),
      value.title.trim() === "" ? card.title : value.title.trim(),
    ),
  );
  const lastPart = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const find = async () => {
      const next = await loadSlot();
      if (active) {
        setSlot(next);
      }
    };
    void find();
    return () => {
      active = false;
    };
  }, [loadSlot]);

  const change = (next: Draft, now: boolean) => {
    setDraft(next);
    autosave.queue(next, now);
  };
  const setParts = (parts: readonly DraftPart[], now: boolean) => {
    change({ ...draft, parts }, now);
  };

  const { parts } = draft;
  const total = parts.length;
  const invalid =
    parts.some(
      (part) =>
        xLength(part.text) > captionMax || (part.itemId === null && part.text.trim() === ""),
    ) || (parts[0]?.text ?? "").trim() === "";
  const ready =
    total > 0 &&
    !invalid &&
    !(when === "at" && fromLocalInput(at) === null) &&
    !(when === "auto" && slot === null);
  const have = new Set(parts.map((part) => part.itemId));
  const pickable = cards.filter((item) => !item.thread && !have.has(item.id));

  const close = async () => {
    await autosave.flush();
    onClose();
  };

  const split = async () => {
    await autosave.flush();
    await onSplit(card.threadId);
  };

  const post = async () => {
    setBusy(true);
    await autosave.settle();
    const title = draft.title.trim() === "" ? card.title : draft.title.trim();
    const done = await onPost(
      {
        parts: inputsOf(parts),
        scheduleAt: when === "at" ? fromLocalInput(at) : null,
        threadId: card.threadId,
        title,
        when,
      },
      { ...card, parts, title },
    );
    if (!done) {
      setBusy(false);
    }
  };

  return (
    <>
      <Panel
        description="Edit every post of the thread, then post or schedule it"
        footer={
          picking ? undefined : (
            <div className="flex flex-col gap-3">
              <WhenPicker
                at={at}
                onAt={setAt}
                onWhen={setWhen}
                schedule={schedule}
                slot={slot}
                testId="thread-when"
                when={when}
              />
              <Button
                className="h-12 text-base"
                data-testid="thread-submit"
                disabled={!ready || busy}
                onClick={() => {
                  void post();
                }}
                size="lg"
              >
                {busy && <Spinner data-icon="inline-start" />}
                {postLabel(when, at, slot, total, schedule.timeZone)}
              </Button>
            </div>
          )
        }
        headerAction={
          <span
            className="text-xs text-muted-foreground"
            data-state={autosave.state}
            data-testid="thread-saved"
          >
            {SAVE_LABELS.get(autosave.state)}
          </span>
        }
        onOpenChange={(next) => {
          if (!next) {
            void close();
          }
        }}
        open={open}
        size="tall"
        testId="thread-sheet"
        title={
          <Input
            aria-label="Thread name"
            autoComplete="off"
            className="h-9 border-transparent bg-transparent px-1 text-lg font-medium shadow-none"
            data-testid="thread-title"
            onChange={(event) => {
              change({ ...draft, title: event.target.value }, false);
            }}
            value={draft.title}
          />
        }
      >
        {picking ? (
          <PiecePicker
            cards={pickable}
            onBack={() => {
              setPicking(false);
            }}
            onPick={(piece) => {
              setParts([...parts, pieceOf(piece)], true);
              setPicking(false);
            }}
          />
        ) : (
          <div className="flex flex-col gap-5 pb-4">
            {parts.map((part, index) => (
              <div key={part.key} ref={index === total - 1 ? lastPart : undefined}>
                <ThreadPart
                  captionMax={captionMax}
                  index={index}
                  onChange={(text) => {
                    setParts(
                      parts.map((item) => (item.key === part.key ? { ...item, text } : item)),
                      false,
                    );
                  }}
                  onMove={(by) => {
                    const next = parts.filter((item) => item.key !== part.key);
                    next.splice(index + by, 0, part);
                    setParts(next, true);
                  }}
                  onRemove={() => {
                    setParts(
                      parts.filter((item) => item.key !== part.key),
                      true,
                    );
                  }}
                  part={part}
                  total={total}
                />
              </div>
            ))}
            <div className="flex gap-2">
              <Button
                className="h-11 flex-1"
                data-testid="thread-add-text"
                onClick={() => {
                  setParts([...parts, textPart()], false);
                  window.requestAnimationFrame(() => {
                    lastPart.current?.querySelector("textarea")?.focus();
                  });
                }}
                variant="outline"
              >
                <PlusIcon data-icon="inline-start" />
                Text post
              </Button>
              <Button
                className="h-11 flex-1"
                data-testid="thread-add-piece"
                onClick={() => {
                  setPicking(true);
                }}
                variant="outline"
              >
                <PlusIcon data-icon="inline-start" />
                Piece
              </Button>
            </div>
            <Separator />
            <div className="flex flex-wrap gap-2">
              <Button
                data-testid="thread-ask-agent"
                onClick={() => {
                  void autosave.flush();
                  onAskAgent(card);
                }}
                variant="ghost"
              >
                <SparklesIcon data-icon="inline-start" />
                Ask your agent to change it
              </Button>
              <Button
                data-testid="thread-delete"
                onClick={() => {
                  setConfirmSplit(true);
                }}
                variant="ghost"
              >
                <Trash2Icon data-icon="inline-start" />
                Delete thread
              </Button>
            </div>
          </div>
        )}
      </Panel>
      <AlertDialog onOpenChange={setConfirmSplit} open={confirmSplit}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this thread?</AlertDialogTitle>
            <AlertDialogDescription>
              The pieces stay in your feed as their own cards; only the thread and its captions go.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void split();
              }}
              variant="destructive"
            >
              Delete thread
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export const ThreadSheet = ({ request, ...props }: ThreadSheetProps) => {
  const shown = useLastDefined(request);
  return shown === null ? null : (
    <ThreadEditor {...props} key={shown.key} open={request !== null} request={shown} />
  );
};
