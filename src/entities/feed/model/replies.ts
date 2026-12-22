// What the owner's writes answer, normalized into one reply (each write sets some of its fields), and the live feed's
// status fields.
import type { FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";
import { threadToCard } from "./card";
import type { Card, LiveThread, Rejection } from "./card";

type LiveFeed = FunctionReturnType<typeof api.live.feed>;

/** The status fields that come with every live feed result. */
export type FeedStatus = Omit<LiveFeed, "items" | "reqs">;
export type XAccount = LiveFeed["xAccount"];

/** A decision, a thread action, a batch or a request action: what was queued and what to do after it. */
export interface WriteReply {
  readonly deferred: string | null;
  /** The same approval came in twice (a retried tap): nothing new was queued. */
  readonly duplicate: boolean;
  /** A failed quote was parked for the owner instead of retried through X. */
  readonly handedOff: boolean;
  readonly of: number;
  readonly rejection: Rejection | null;
  readonly requestId: string | null;
  readonly runAt: string | null;
  /** A thread partly on X was stopped instead of undone. */
  readonly stopped: boolean;
  readonly thread: Card | null;
  readonly up: number;
  readonly when: string | null;
}

/** Any owner mutation's accepted answer: the fields it may set (the rest of it is not read). */
export interface ReplyFields {
  readonly deferred?: string | null;
  readonly duplicate?: boolean;
  readonly handedOff?: boolean;
  readonly of?: number;
  readonly ok?: true;
  readonly rejection?: Rejection | null;
  readonly requestId?: string;
  readonly runAt?: string | null;
  readonly stopped?: boolean;
  readonly thread?: Omit<LiveThread, "regen"> | null;
  readonly up?: number;
  readonly when?: string | null;
}

export const toReply = (fields: ReplyFields): WriteReply => ({
  deferred: fields.deferred ?? null,
  duplicate: fields.duplicate ?? false,
  handedOff: fields.handedOff ?? false,
  of: fields.of ?? 0,
  rejection: fields.rejection ?? null,
  requestId: fields.requestId ?? null,
  runAt: fields.runAt ?? null,
  stopped: fields.stopped ?? false,
  thread:
    fields.thread === undefined || fields.thread === null ? null : threadToCard(fields.thread),
  up: fields.up ?? 0,
  when: fields.when ?? null,
});
