"use client";
// "Make a thread": pick the pieces, this card first, then its batch-mates in order, then the rest of the feed. The
// pieces stay in the feed as their own cards; the thread gets its own captions.
import Image from "next/image";
import { useState } from "react";
import { cardLine, cardThumb } from "@/entities/feed";
import type { Card } from "@/entities/feed";
import { Panel, useLastDefined } from "@/modules/overlay";
import { Button } from "@/ui/button";
import { FieldDescription } from "@/ui/field";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/ui/item";
import { Spinner } from "@/ui/spinner";
import { Checkbox } from "@/ui/checkbox";

export interface MakeThreadRequest {
  readonly card: Card;
  readonly key: string;
}

interface MakeThreadSheetProps {
  /** The live queue to pick from. */
  readonly cards: readonly Card[];
  readonly onClose: () => void;
  /** Make the thread from these pieces, in this order; true when it was made. */
  readonly onMake: (itemIds: readonly string[]) => Promise<boolean>;
  readonly request: MakeThreadRequest | null;
}

/** This card, its batch-mates by number, then everything else. */
const candidates = (card: Card, cards: readonly Card[]) => {
  const pool = cards.filter((item) => !item.thread && item.id !== card.id);
  const sameBatch = (item: Card) => card.batch !== null && item.batch === card.batch;
  return [
    card,
    ...pool.filter(sameBatch).toSorted((left, right) => (left.num ?? 0) - (right.num ?? 0)),
    ...pool.filter((item) => !sameBatch(item)),
  ];
};

const MakeThreadForm = ({
  cards,
  onClose,
  onMake,
  open,
  request,
}: Omit<MakeThreadSheetProps, "request"> & {
  readonly open: boolean;
  readonly request: MakeThreadRequest;
}) => {
  const { card } = request;
  const list = candidates(card, cards);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set([card.id]));
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    if (!(await onMake(list.filter((item) => picked.has(item.id)).map((item) => item.id)))) {
      setBusy(false);
    }
  };
  return (
    <Panel
      description="Pick the pieces for a new thread"
      footer={
        <Button
          className="h-12 text-base"
          data-testid="make-thread-submit"
          disabled={picked.size === 0 || busy}
          onClick={() => {
            void make();
          }}
          size="lg"
        >
          {busy && <Spinner data-icon="inline-start" />}
          {picked.size === 0 ? "Pick a piece" : `Make thread (${picked.size})`}
        </Button>
      }
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      size="tall"
      testId="make-thread-sheet"
      title="Make a thread"
    >
      <div className="flex flex-col gap-3 pb-4">
        <FieldDescription>
          Pick the pieces. They stay in your feed as their own cards, and the thread gets its own
          captions.
        </FieldDescription>
        <ItemGroup className="gap-2">
          {list.map((item, index) => {
            const thumb = cardThumb(item);
            const on = picked.has(item.id);
            return (
              <Item asChild key={item.id} size="sm" variant="outline">
                <label data-testid="make-thread-option" htmlFor={`make-${item.id}`}>
                  <ItemMedia variant="image">
                    {thumb === null ? (
                      <span className="flex size-full items-center justify-center bg-muted">#</span>
                    ) : (
                      <Image alt="" height={40} src={thumb} unoptimized width={40} />
                    )}
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle className="line-clamp-2">{cardLine(item)}</ItemTitle>
                    <ItemDescription>
                      #{item.num ?? ""}
                      {index > 0 && card.batch !== null && item.batch === card.batch
                        ? " · same batch"
                        : ""}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Checkbox
                      checked={on}
                      className="size-5"
                      data-testid="make-thread-check"
                      id={`make-${item.id}`}
                      onCheckedChange={(checked) => {
                        const next = new Set(picked);
                        if (checked === true) {
                          next.add(item.id);
                        } else {
                          next.delete(item.id);
                        }
                        setPicked(next);
                      }}
                    />
                  </ItemActions>
                </label>
              </Item>
            );
          })}
        </ItemGroup>
      </div>
    </Panel>
  );
};

export const MakeThreadSheet = ({ request, ...props }: MakeThreadSheetProps) => {
  const shown = useLastDefined(request);
  return shown === null ? null : (
    <MakeThreadForm {...props} key={shown.key} open={request !== null} request={shown} />
  );
};
