"use client";
// The middle of the screen: the swipe deck (or the desktop grid) and, after a skip, the full-screen reason sheet.
import { toast } from "sonner";
import { CardDialog, CardGrid, Deck } from "@/features/deck";
import { RejectBar } from "@/features/skipped";
import type { Card } from "@/entities/feed";
import { replyOf } from "../hooks/feed-controls";
import { heldCard } from "../hooks/feed-sheet";
import type { FeedPage } from "../hooks/use-feed-page";
import { DeckEmpty } from "./deck-empty";
import { RefreshCwIcon } from "lucide-react";
import { Button } from "@/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/ui/empty";
import { DeckSkeleton } from "./loading-shell";

export const FeedMain = ({ page }: { readonly page: FeedPage }) => {
  const { cards, deck, sheet } = page;
  const empty = <DeckEmpty onBatch={page.handleOpenBatch} onSkipped={page.handleOpenSkipped} />;
  const keys = sheet.kind === "none" && page.grid.big === null;
  const handleReason = async (card: Card, reason: string) => {
    const reply = replyOf(await page.writes.saveReason(card.id, reason));
    if (reply === null) {
      return false;
    }
    page.setRejectFor(null);
    toast("Reason saved · open until your agent settles it");
    return true;
  };
  const handleDismiss = () => {
    page.setRejectFor(null);
  };
  if (page.feedError) {
    return (
      <Empty className="flex-1" data-testid="feed-error">
        <EmptyHeader>
          <EmptyTitle>Can&rsquo;t reach the feed</EmptyTitle>
          <EmptyDescription>Reconnecting… Your decisions are safe on the server.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button
            onClick={() => {
              window.location.reload();
            }}
            variant="outline"
          >
            <RefreshCwIcon data-icon="inline-start" />
            Reload
          </Button>
        </EmptyContent>
      </Empty>
    );
  }
  if (!page.ready) {
    return <DeckSkeleton />;
  }
  return (
    <main className="relative flex min-h-0 flex-1 flex-col">
      {page.grid.shown ? (
        <CardGrid
          cards={cards}
          empty={empty}
          handlers={deck.handlers}
          keys={keys}
          onOpen={page.handleOpenBig}
        />
      ) : (
        <Deck
          cards={cards}
          empty={empty}
          frontId={page.frontId}
          handlers={deck.handlers}
          heldId={heldCard(sheet)}
          keys={keys}
        />
      )}
      <CardDialog card={page.grid.big} handlers={deck.handlers} onClose={page.grid.handleClose} />
      <RejectBar card={page.rejectFor} onDismiss={handleDismiss} onSave={handleReason} />
    </main>
  );
};
