"use client";
// The details sheet any Activity row opens: the card itself (media, caption), where it is now, its live regeneration
// state, the facts (piece, guidance, what the agent said, the request), and the actions that fit. Everything updates
// live while it is open.
import {
  CardBadges,
  CardMedia,
  cardName,
  QuoteSnippet,
  RegenStatus,
  RejectionNote,
  whereText,
} from "@/entities/feed";
import type { Detail, DetailItem, Regen, Request } from "@/entities/feed";
import { Panel } from "@/modules/overlay";
import { formatAgo, formatMoment } from "@/modules/time";
import { Badge } from "@/ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/ui/empty";
import { Separator } from "@/ui/separator";
import { Skeleton } from "@/ui/skeleton";
import { DetailActions } from "./detail-actions";
import type { DetailHandlers } from "./detail-actions";
import { DetailMenu } from "./detail-menu";

interface DetailSheetProps {
  /** null while it loads, "error" when it could not be read. */
  readonly detail: Detail | "error" | null;
  readonly handlers: DetailHandlers;
  readonly onClose: () => void;
  readonly open: boolean;
  readonly timeZone: string;
}

const LIVE_EDIT = new Set(["claimed", "done", "failed", "queued", "sent", "working"]);

/** An edit request as the card's regeneration state, while the card waits for it. */
const regenOf = (request: Request | null): Regen | null =>
  request?.kind === "edit" && LIVE_EDIT.has(request.status)
    ? {
        at: request.created,
        claimedAt: null,
        images: request.payload.images.length,
        note: request.payload.text,
        requestId: request.id,
        result: request.result,
        status: request.status,
        updated: request.updated,
      }
    : null;

/** When the card goes out: its decision's slot, or a waiting request's run time. */
const whenOf = (item: DetailItem, request: Request | null, timeZone: string) => {
  if (item.decision?.scheduleAt !== null && item.decision?.scheduleAt !== undefined) {
    return formatMoment(item.decision.scheduleAt, timeZone);
  }
  return request?.runAt !== null && request?.status === "queued"
    ? formatMoment(request.runAt, timeZone)
    : "";
};

const Fact = ({ label, value }: { readonly label: string; readonly value: string | null }) =>
  value === null || value === "" ? null : (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm whitespace-pre-wrap">{value}</dd>
    </div>
  );

const requestLine = (request: Request | null) =>
  request === null ? null : `${request.kind} · ${request.status} · ${formatAgo(request.updated)}`;

const ItemBody = ({
  detail,
  item,
  timeZone,
}: {
  readonly detail: Detail;
  readonly item: DetailItem;
  readonly timeZone: string;
}) => {
  const { request } = detail;
  const when = whenOf(item, request, timeZone);
  const regen = item.where === "edit" || item.where === "queue" ? regenOf(request) : null;
  const ratio = item.aspect === null || item.aspect <= 0 ? 1 : 1 / item.aspect;
  return (
    <div className="flex flex-col gap-4">
      {item.media !== null && (
        <div
          className="mx-auto w-full max-w-md overflow-hidden rounded-xl bg-black"
          style={{ aspectRatio: String(Math.max(0.6, Math.min(ratio, 1.8))) }}
        >
          <CardMedia controls fallback={item.title} source={item} />
        </div>
      )}
      <p className="text-base whitespace-pre-wrap">
        {[item.caption, item.title].find((text) => text !== "") ?? "No caption yet"}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          data-testid="detail-where"
          data-where={item.where}
          variant={item.where === "failed" ? "destructive" : "secondary"}
        >
          {whereText(item.where)}
          {when === "" ? "" : ` · ${when}`}
        </Badge>
        <CardBadges card={item} />
      </div>
      {regen !== null && <RegenStatus regen={regen} />}
      <RejectionNote rejection={item.rejection} />
      <QuoteSnippet card={item} />
      <Separator />
      <dl className="flex flex-col gap-3">
        <Fact label="Piece" value={cardName(item)} />
        <Fact
          label="Your guidance"
          value={request?.kind === "edit" ? request.payload.text : null}
        />
        <Fact label="Agent" value={request?.result ?? item.decision?.error ?? null} />
        <Fact label="Request" value={requestLine(request)} />
        <Fact label="Quote" value={item.quote?.url ?? null} />
      </dl>
    </div>
  );
};

interface RequestFacts {
  readonly agent: string | null;
  readonly brief: string | null;
  readonly images: string | null;
  readonly kind: string;
  readonly sent: string;
  readonly status: string;
  readonly updated: string;
}

const requestFacts = (request: Request | null, threadStatus: string): RequestFacts => {
  if (request === null) {
    return {
      agent: null,
      brief: null,
      images: null,
      kind: "thread",
      sent: "",
      status: threadStatus,
      updated: "",
    };
  }
  const { images, text } = request.payload;
  return {
    agent: request.result,
    brief: text,
    images: images.length === 0 ? null : String(images.length),
    kind: request.kind === "batch" ? `Batch of ${request.payload.count}` : request.kind,
    sent: formatAgo(request.created),
    status: request.status,
    updated: formatAgo(request.updated),
  };
};

const RequestBody = ({ detail }: { readonly detail: Detail }) => {
  const { request, thread } = detail;
  if (request === null && thread === null) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>This request is gone</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }
  const facts = requestFacts(request, thread?.status ?? "");
  const parts = (thread?.parts ?? []).map((part, index) => `${index + 1}. ${part.text}`).join("\n");
  return (
    <div className="flex flex-col gap-4">
      <Badge data-testid="detail-where" data-where={facts.status} variant="secondary">
        {facts.kind} · {facts.status}
      </Badge>
      <dl className="flex flex-col gap-3">
        <Fact label="Brief" value={facts.brief} />
        <Fact label="Images" value={facts.images} />
        <Fact label="Agent" value={facts.agent} />
        <Fact label="Thread" value={parts} />
        <Fact label="Sent" value={facts.sent} />
        <Fact label="Updated" value={facts.updated} />
      </dl>
    </div>
  );
};

const titleOf = (detail: Detail | "error" | null) => {
  if (detail === null || detail === "error") {
    return "Details";
  }
  if (detail.item !== null) {
    return `#${detail.item.num ?? ""} ${detail.item.title}`.trim();
  }
  if (detail.thread !== null) {
    return detail.thread.title;
  }
  return detail.request?.kind === "batch" ? "Batch request" : "Request";
};

const Body = ({ detail, handlers, timeZone }: Omit<DetailSheetProps, "onClose" | "open">) => {
  if (detail === null) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="aspect-square w-full max-w-md self-center rounded-xl" />
        <Skeleton className="h-5 w-3/4" />
        <Skeleton className="h-5 w-1/2" />
      </div>
    );
  }
  if (detail === "error") {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>Could not load the details</EmptyTitle>
          <EmptyDescription>Check the connection and open it again.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  const guidance = detail.request?.kind === "edit" ? detail.request.payload.text : "";
  return (
    <div className="flex flex-col gap-5 pb-4">
      {detail.item === null ? (
        <RequestBody detail={detail} />
      ) : (
        <ItemBody detail={detail} item={detail.item} timeZone={timeZone} />
      )}
      <DetailActions detail={detail} guidance={guidance} handlers={handlers} />
    </div>
  );
};

export const DetailSheet = ({ detail, handlers, onClose, open, timeZone }: DetailSheetProps) => (
  <Panel
    description="Where this card or request is now, and what you can do with it"
    headerAction={
      detail === null || detail === "error" ? undefined : (
        <DetailMenu detail={detail} handlers={handlers} />
      )
    }
    onOpenChange={(next) => {
      if (!next) {
        onClose();
      }
    }}
    open={open}
    size="tall"
    testId="detail-sheet"
    title={titleOf(detail)}
  >
    <Body detail={detail} handlers={handlers} timeZone={timeZone} />
  </Panel>
);
