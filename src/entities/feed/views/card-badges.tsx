"use client";
// The small facts under a card: Updated (a revision landed), Later, which thread a piece is in, the quoted post, and the
// regeneration chip. Quote links open X in a new tab and never start a swipe.
import { ExternalLinkIcon, RefreshCwIcon, TriangleAlertIcon } from "lucide-react";
import { Badge } from "@/ui/badge";
import { cn } from "@/ui/utils";
import { quoteHref, threadTag } from "../model/card";
import type { Card } from "../model/card";

/** Taps on a link inside a swipeable card open the link; they never start a drag or bubble into card handlers. */
const stopGesture = (event: React.SyntheticEvent) => {
  event.stopPropagation();
};

export const QuoteBadge = ({ card }: { readonly card: Card }) => {
  if (card.quote === null) {
    return null;
  }
  const label = `Quotes @${card.quote.handle === "" ? "post" : card.quote.handle}`;
  const href = quoteHref(card);
  if (href === null) {
    return <Badge variant="outline">{label}</Badge>;
  }
  return (
    <Badge asChild data-no-drag="" variant="outline">
      <a
        href={href}
        onClick={stopGesture}
        onPointerDown={stopGesture}
        rel="noopener noreferrer"
        target="_blank"
      >
        {label}
        <ExternalLinkIcon data-icon="inline-end" />
      </a>
    </Badge>
  );
};

const revisionLine = (card: Card) => {
  const { revision } = card;
  if (revision === null || revision === undefined) {
    return null;
  }
  const changed = revision.changed.join(", ");
  const kept = revision.kept.join(", ");
  if (changed === "" && kept === "") {
    return null;
  }
  if (changed === "") {
    return `Kept: ${kept}`;
  }
  if (kept === "") {
    return `Changed: ${changed}`;
  }
  return `Changed: ${changed}. Kept: ${kept}`;
};

export const CardBadges = ({
  card,
  className,
}: {
  readonly card: Card;
  readonly className?: string;
}) => {
  const tag = threadTag(card);
  const summary = card.edited && card.regen === null ? revisionLine(card) : null;
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex flex-wrap items-center gap-1.5">
        {card.edited && card.regen === null && <Badge data-testid="badge-updated">Updated</Badge>}
        {card.deferred !== null && <Badge variant="secondary">Later</Badge>}
        {card.thread && <Badge variant="secondary">Thread · {card.parts.length} posts</Badge>}
        {tag !== null && <Badge variant="secondary">{tag}</Badge>}
        <QuoteBadge card={card} />
      </div>
      {summary !== null && (
        <p className="text-xs text-muted-foreground" data-testid="revision-summary">
          {summary}
        </p>
      )}
    </div>
  );
};

/** The chip over a card's media while it is out for regeneration. */
export const RegenChip = ({ card }: { readonly card: Card }) => {
  if (card.regen === null) {
    return null;
  }
  const failed = card.regen.status === "failed";
  return (
    <Badge variant={failed ? "destructive" : "secondary"}>
      {failed ? (
        <TriangleAlertIcon data-icon="inline-start" />
      ) : (
        <RefreshCwIcon data-icon="inline-start" />
      )}
      {failed ? "Regeneration failed" : "Out for regeneration"}
    </Badge>
  );
};

/** The quoted post's text: context without crowding the media. */
export const QuoteSnippet = ({ card }: { readonly card: Card }) => {
  const text = (card.quote?.text ?? "").trim();
  if (text === "") {
    return null;
  }
  const href = quoteHref(card);
  const snippet = (
    <span className="line-clamp-2 border-l-2 pl-2 text-sm text-muted-foreground">{text}</span>
  );
  return href === null ? (
    snippet
  ) : (
    <a
      className="block"
      data-no-drag=""
      href={href}
      onClick={stopGesture}
      onPointerDown={stopGesture}
      rel="noopener noreferrer"
      target="_blank"
    >
      {snippet}
    </a>
  );
};
