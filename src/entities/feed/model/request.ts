// Requests: posts and threads waiting for the publisher, and edit and batch requests waiting for the agent. One Activity
// row per request, with the words the phone shows for its state. The rows come typed from the live queries; only a
// request's payload is untyped (`v.any()`, the agent's business), so the few fields the phone reads are decoded here.
import type { FunctionReturnType } from "convex/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { api } from "@convex/_generated/api";
import { formatAgo, formatMoment } from "@/modules/time";
import { threadToCard, toDetailItem } from "./card";
import type { Card, DetailItem } from "./card";

const orDefault = <S extends Schema.Top>(schema: S, value: S["Encoded"]) =>
  schema.pipe(Schema.withDecodingDefault(Effect.succeed(value)));
const Text = orDefault(Schema.String, "");

/** The fields of a request payload the phone reads (the rest is the agent's business). */
export const PayloadSchema = Schema.Struct({
  caption: Text,
  count: orDefault(Schema.Finite, 10),
  images: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  parts: Schema.Array(Schema.Struct({ text: Text })).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  quoteUrl: Text,
  text: Text,
  /** A thread edit names its thread. */
  thread: orDefault(Schema.NullOr(Schema.String), null),
});
export type Payload = typeof PayloadSchema.Type;

const EMPTY_PAYLOAD: Payload = {
  caption: "",
  count: 10,
  images: [],
  parts: [],
  quoteUrl: "",
  text: "",
  thread: null,
};

export const hasQuotePayload = (payload: Payload) => payload.quoteUrl.trim() !== "";
const decodePayload = Schema.decodeUnknownOption(PayloadSchema);
/** A payload the phone can read; one of another shape reads as empty. */
const payloadOf = (payload: Schema.JsonObject) =>
  Option.getOrElse(decodePayload(payload), () => EMPTY_PAYLOAD);

type LiveRow = FunctionReturnType<typeof api.live.activity>[number];
type LiveDetail = FunctionReturnType<typeof api.live.detail>;
type LiveRequest = NonNullable<LiveDetail["request"]>;

export interface ActivityRow extends Omit<LiveRow, "payload"> {
  readonly payload: Payload;
}

export const toActivityRow = (row: LiveRow): ActivityRow => ({
  ...row,
  payload: payloadOf(row.payload),
});

export interface Request extends Omit<LiveRequest, "payload"> {
  readonly payload: Payload;
}

/** Everything about one card or request, for the details sheet. */
export interface Detail {
  readonly item: DetailItem | null;
  readonly request: Request | null;
  readonly thread: Card | null;
}

export const toDetail = (live: LiveDetail): Detail => ({
  item: live.item === null ? null : toDetailItem(live.item),
  request:
    live.request === null ? null : { ...live.request, payload: payloadOf(live.request.payload) },
  thread: live.thread === null ? null : threadToCard(live.thread),
});

/** Which card or request a details sheet is about. */
export interface DetailTarget {
  readonly itemId?: string;
  readonly requestId?: string;
  readonly threadId?: string;
}

// ---- words and groups ----

const POST_LABELS = new Map([
  ["awaiting_owner", "Waiting for you to post the quote in X"],
  ["claimed", "Posting…"],
  ["done", "Posted"],
  ["failed", "Failed"],
  ["posted", "Posted"],
  ["posting", "Posting…"],
  ["queued", "Posting soon"],
  ["scheduled", "Scheduled"],
]);

const LABELS = new Map([
  [
    "batch",
    new Map([
      ["claimed", "Your agent picked it up"],
      ["done", "Done"],
      ["failed", "Failed"],
      ["queued", "Waiting for your agent"],
      ["sent", "Sent to your agent"],
      ["working", "Your agent is working on it"],
    ]),
  ],
  [
    "edit",
    new Map([
      ["claimed", "In progress: your agent picked it up"],
      ["done", "Revised card is back in the feed"],
      ["failed", "Regeneration failed"],
      ["queued", "Sent back: waiting for your agent"],
      ["sent", "Sent to your agent"],
      ["working", "Regenerating…"],
    ]),
  ],
  ["post", POST_LABELS],
  ["thread", POST_LABELS],
]);

export const isPostKind = (kind: string) => kind === "post" || kind === "thread";

const IN_FLIGHT = new Set(["claimed", "posting", "queued"]);
const LIVE_EDIT = new Set(["claimed", "queued", "sent", "working"]);
const FINISHED = new Set(["done", "posted"]);

/** A post or thread waiting for a time more than a minute away. */
export const isLater = (row: Pick<ActivityRow, "kind" | "runAt" | "status">) =>
  isPostKind(row.kind) &&
  row.status === "queued" &&
  row.runAt !== null &&
  new Date(row.runAt).getTime() > Date.now() + 60_000;

/** An edit request the agent has not finished: its row updates live. */
export const isLiveEdit = (row: ActivityRow) => row.kind === "edit" && LIVE_EDIT.has(row.status);

export const requestTitle = (row: ActivityRow) => {
  const { payload } = row;
  if (row.kind === "batch") {
    return `Batch of ${payload.count}${payload.text === "" ? "" : `: ${payload.text}`}`;
  }
  if (row.kind === "edit") {
    return payload.thread === null
      ? `Edit #${row.num ?? ""}: ${payload.text}`
      : `Edit thread: ${payload.text}`;
  }
  if (row.kind === "thread") {
    return `Thread (${payload.parts.length}): ${payload.caption}`;
  }
  return payload.caption === "" ? (row.title ?? "") : payload.caption;
};

const imagesPrefix = (row: ActivityRow) => {
  const count = row.payload.images.length;
  return count > 0 ? `${count} image${count > 1 ? "s" : ""} · ` : "";
};

export const requestStatus = (row: ActivityRow, timeZone: string) => {
  const later = isLater(row);
  const label = later
    ? `Scheduled ${formatMoment(row.runAt, timeZone)}${row.when === "auto" ? " · hot hours" : ""}`
    : (LABELS.get(row.kind)?.get(row.status) ?? row.status);
  const prefix = imagesPrefix(row);
  const result = row.result ?? "";
  if (row.status === "failed") {
    return prefix + (result === "" ? "Failed" : result);
  }
  if (row.kind === "thread" && result !== "" && !later) {
    return prefix + result;
  }
  if (row.status === "done" && result !== "") {
    return `${prefix}${label} · ${result}`;
  }
  if (later) {
    return prefix + label + (result === "" ? "" : ` · ${result}`);
  }
  if (row.status === "posted" && result !== "" && result !== "posted") {
    return `${prefix}${label} · ${result}`;
  }
  return `${prefix}${label} · ${formatAgo(row.updated)}`;
};

/** What a row's quick action is: stop or undo a post on its way, retry a failure, cancel a waiting request. */
export type RowAction = "cancel" | "retry" | "stop" | "undo" | "view" | null;

export const rowAction = (row: ActivityRow): RowAction => {
  const post = isPostKind(row.kind);
  if (post && row.status === "awaiting_owner") {
    return "view";
  }
  if (post && IN_FLIGHT.has(row.status)) {
    return row.url === null ? "undo" : "stop";
  }
  if (post && row.url !== null && row.status !== "failed") {
    return "view";
  }
  if (row.status === "failed") {
    return "retry";
  }
  return row.status === "queued" ? "cancel" : null;
};

/** A retry of a post whose outcome on X is unknown asks first: it may already be up. */
export const mayBeOnX = (row: ActivityRow) => /Check X/iu.test(row.result ?? "");

export interface ActivityGroup {
  readonly name:
    | "Done"
    | "In progress"
    | "Needs attention"
    | "Scheduled"
    | "Waiting"
    | "Waiting for you";
  readonly rows: readonly ActivityRow[];
  /** Scheduled posts can be dragged into a new order (the times stay, the posts move). */
  readonly sortable: boolean;
}

export type ActivityTabId = "done" | "pending" | "progress";

/** One tab of the Activity sheet: its groups, and how many requests they hold. */
export interface ActivityTab {
  readonly count: number;
  readonly groups: readonly ActivityGroup[];
  readonly id: ActivityTabId;
  readonly label: "Done" | "In progress" | "Pending";
}

const byRunAt = (left: ActivityRow, right: ActivityRow) =>
  new Date(left.runAt ?? 0).getTime() - new Date(right.runAt ?? 0).getTime();

const tabOf = (
  id: ActivityTabId,
  label: ActivityTab["label"],
  groups: readonly ActivityGroup[],
): ActivityTab => {
  const shown = groups.filter((group) => group.rows.length > 0);
  return {
    count: shown.reduce((sum, group) => sum + group.rows.length, 0),
    groups: shown,
    id,
    label,
  };
};

/**
 * Pending: failed requests first, then scheduled posts (next to post on top), then requests waiting for the agent or
 * the publisher. In progress: what the agent or the publisher is working on. Done: the latest finished.
 */
export const activityTabs = (rows: readonly ActivityRow[]): readonly ActivityTab[] => {
  const failed = rows.filter((row) => row.status === "failed");
  const awaitingOwner = rows.filter((row) => row.status === "awaiting_owner");
  const scheduled = rows.filter(isLater).toSorted(byRunAt);
  const waiting = rows.filter((row) => row.status === "queued" && !isLater(row));
  const inProgress = rows.filter(
    (row) =>
      row.status !== "queued" &&
      row.status !== "failed" &&
      row.status !== "awaiting_owner" &&
      !FINISHED.has(row.status),
  );
  const done = rows.filter((row) => FINISHED.has(row.status));
  return [
    tabOf("pending", "Pending", [
      {
        name: "Waiting for you",
        rows: awaitingOwner.slice(0, 50),
        sortable: false,
      },
      { name: "Needs attention", rows: failed.slice(0, 50), sortable: false },
      { name: "Scheduled", rows: scheduled.slice(0, 50), sortable: scheduled.length > 1 },
      { name: "Waiting", rows: waiting.slice(0, 50), sortable: false },
    ]),
    tabOf("progress", "In progress", [
      { name: "In progress", rows: inProgress.slice(0, 50), sortable: false },
    ]),
    tabOf("done", "Done", [{ name: "Done", rows: done.slice(0, 25), sortable: false }]),
  ];
};

/** Where a card is now, in words. */
const WHERE = new Map([
  ["awaiting_owner", "Waiting for you in X"],
  ["edit", "Out for regeneration"],
  ["failed", "Failed"],
  ["pass", "Skipped"],
  ["posted", "Posted"],
  ["posting", "Posting now"],
  ["queue", "In your swipe queue"],
  ["queued", "Posting soon"],
  ["scheduled", "Scheduled"],
  ["skipped", "Skipped"],
]);

export const whereText = (where: string) => WHERE.get(where) ?? where;

/** Fact label for the request behind a details sheet (keeps post state separate from request history). */
export const requestFactLabel = (request: Pick<Request, "kind">): string => {
  if (request.kind === "batch") {
    return "Batch request";
  }
  if (request.kind === "edit") {
    return "Edit request";
  }
  if (request.kind === "thread") {
    return "Thread request";
  }
  if (request.kind === "post") {
    return "Post request";
  }
  return "Request";
};

/**
 * Human line for a request in the details sheet: status words + when it last changed.
 * Never raw `edit · done` next to a Scheduled post badge.
 */
export const detailRequestLine = (
  request: Pick<Request, "kind" | "status" | "updated">,
): string => {
  const label = LABELS.get(request.kind)?.get(request.status) ?? request.status;
  return `${label} · ${formatAgo(request.updated)}`;
};
