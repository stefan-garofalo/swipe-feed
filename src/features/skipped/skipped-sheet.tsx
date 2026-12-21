"use client";
// Skipped cards, newest first: each with its reason (open until the agent settles it), a way to add or edit the
// reason, and Restore, which puts the card back in front of the deck.
import { RotateCcwIcon } from "lucide-react";
import Image from "next/image";
import { useEffect, useState } from "react";
import { cardLine, cardThumb, RejectionNote } from "@/entities/feed";
import type { Card, Rejection } from "@/entities/feed";
import type { Outcome } from "@/integrations/effect";
import { Panel, useLastDefined } from "@/modules/overlay";
import { formatAgo } from "@/modules/time";
import { Button } from "@/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/ui/item";
import { Skeleton } from "@/ui/skeleton";
import { ReasonForm } from "./reason-form";

export interface SkippedPage {
  readonly cards: readonly Card[];
  readonly total: number;
}

interface SkippedSheetProps {
  readonly load: (offset: number) => Promise<Outcome<SkippedPage>>;
  readonly onClose: () => void;
  /** Restore the card; true when it is back in the feed. */
  readonly onRestore: (card: Card) => Promise<boolean>;
  /** Save a reason; answers the stored rejection, or null when it failed. */
  readonly onSaveReason: (card: Card, reason: string) => Promise<Rejection | null>;
  /** A new key per opening, or null when closed. */
  readonly openKey: string | null;
}

interface Row {
  readonly card: Card;
  readonly restored: boolean;
}

type ListState =
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly rows: readonly Row[]; readonly total: number };

const Thumb = ({ card }: { readonly card: Card }) => {
  const thumb = cardThumb(card);
  return (
    <ItemMedia variant="image">
      {thumb === null ? (
        <span className="flex size-full items-center justify-center bg-muted text-muted-foreground">
          #
        </span>
      ) : (
        <Image alt="" height={40} src={thumb} unoptimized width={40} />
      )}
    </ItemMedia>
  );
};

interface SkippedRowProps {
  readonly onRestore: () => Promise<void>;
  readonly onSaveReason: (reason: string) => Promise<boolean>;
  readonly row: Row;
}

const SkippedRow = ({ onRestore, onSaveReason, row }: SkippedRowProps) => {
  const { card, restored } = row;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Item data-testid="skipped-row" size="sm" variant="outline">
      <Thumb card={card} />
      <ItemContent>
        <ItemTitle className="line-clamp-2">{cardLine(card)}</ItemTitle>
        <ItemDescription>
          #{card.num ?? ""} ·{" "}
          {restored ? "Back in the feed" : `skipped ${formatAgo(card.skippedAt)}`}
        </ItemDescription>
      </ItemContent>
      <ItemActions className="flex-col items-end">
        {!restored && !editing && (
          <Button
            data-testid="skipped-reason"
            onClick={() => {
              setEditing(true);
            }}
            size="sm"
            variant="ghost"
          >
            {card.rejection === null ? "Add reason" : "Edit reason"}
          </Button>
        )}
        <Button
          data-testid="skipped-restore"
          disabled={restored || busy}
          onClick={() => {
            setBusy(true);
            const run = async () => {
              await onRestore();
              setBusy(false);
            };
            void run();
          }}
          size="sm"
          variant="secondary"
        >
          <RotateCcwIcon data-icon="inline-start" />
          {restored ? "Restored" : "Restore"}
        </Button>
      </ItemActions>
      <ItemFooter className="flex-col items-stretch">
        {editing ? (
          <ReasonForm
            autoFocus
            initial={card.rejection?.reason ?? ""}
            label="Reason"
            onCancel={() => {
              setEditing(false);
            }}
            onSave={async (reason) => {
              const saved = await onSaveReason(reason);
              if (saved) {
                setEditing(false);
              }
              return saved;
            }}
            saveLabel="Save"
            testId="skipped-reason-form"
          />
        ) : (
          <RejectionNote rejection={card.rejection} />
        )}
        {!editing && !restored && card.rejection === null && (
          <span className="text-sm text-muted-foreground">No reason yet</span>
        )}
      </ItemFooter>
    </Item>
  );
};

const SkippedList = ({
  load,
  onClose,
  onRestore,
  onSaveReason,
  open,
}: Omit<SkippedSheetProps, "openKey"> & { readonly open: boolean }) => {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  const [more, setMore] = useState(false);

  useEffect(() => {
    let active = true;
    const first = async () => {
      const outcome = await load(0);
      if (active) {
        setState(
          outcome.ok
            ? {
                kind: "ready",
                rows: outcome.value.cards.map((card) => ({ card, restored: false })),
                total: outcome.value.total,
              }
            : { kind: "error", message: outcome.message },
        );
      }
    };
    void first();
    return () => {
      active = false;
    };
  }, [load]);

  const update = (id: string, change: (row: Row) => Row) => {
    setState((current) =>
      current.kind === "ready"
        ? { ...current, rows: current.rows.map((row) => (row.card.id === id ? change(row) : row)) }
        : current,
    );
  };

  const loadMore = async (rows: readonly Row[]) => {
    setMore(true);
    const outcome = await load(rows.length);
    setMore(false);
    if (outcome.ok) {
      setState((current) =>
        current.kind === "ready"
          ? {
              kind: "ready",
              rows: [
                ...current.rows,
                ...outcome.value.cards.map((card) => ({ card, restored: false })),
              ],
              total: outcome.value.total,
            }
          : current,
      );
    }
  };

  return (
    <Panel
      description="Cards you skipped, with their reasons"
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      size="tall"
      testId="skipped-sheet"
      title="Skipped"
    >
      {state.kind === "loading" && (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      )}
      {state.kind === "error" && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Could not load</EmptyTitle>
            <EmptyDescription>{state.message}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {state.kind === "ready" && state.rows.length === 0 && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Nothing skipped</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
      {state.kind === "ready" && state.rows.length > 0 && (
        <div className="flex flex-col gap-3 pb-4">
          <p className="text-sm text-muted-foreground">{state.total} skipped · newest first</p>
          <ItemGroup className="gap-2">
            {state.rows.map((row) => (
              <SkippedRow
                key={row.card.id}
                onRestore={async () => {
                  if (await onRestore(row.card)) {
                    update(row.card.id, (current) => ({ ...current, restored: true }));
                  }
                }}
                onSaveReason={async (reason) => {
                  const rejection = await onSaveReason(row.card, reason);
                  if (rejection !== null) {
                    update(row.card.id, (current) => ({
                      ...current,
                      card: { ...current.card, rejection },
                    }));
                  }
                  return rejection !== null;
                }}
                row={row}
              />
            ))}
          </ItemGroup>
          {state.rows.length < state.total && (
            <Button
              disabled={more}
              onClick={() => {
                void loadMore(state.rows);
              }}
              variant="outline"
            >
              Show more
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
};

export const SkippedSheet = ({ openKey, ...props }: SkippedSheetProps) => {
  const shown = useLastDefined(openKey);
  return shown === null ? null : <SkippedList {...props} key={shown} open={openKey !== null} />;
};
