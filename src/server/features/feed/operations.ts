// The feed as the routes use it: Convex holds the data and the rules (convex/lib/feed.ts); this side adds the server
// settings, pings the owner's devices when drafts land, and shapes the answers.
import { api } from "@convex/_generated/api";
import type { Json } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import { accepted, ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { JsonBody } from "../../platform/http/request";
import { notifyNewDrafts, notifyRevisions } from "../push/operations";
import { XTokens } from "../x-account/tokens";
import { scheduleInfo } from "../schedule/operations";

/** Which card the detail sheet asks about. */
export interface DetailTarget {
  readonly itemId?: string;
  readonly requestId?: string;
  readonly threadId?: string;
}

/** The swipe feed's cards, newest first. */
export const cards = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  return yield* backend.query(api.feed.cards, {});
});

const status = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  return yield* backend.query(api.feed.status, {});
});

/** Publisher, agent and queue health, and whether the pipeline relay is set up. */
export const health = Effect.gen(function* () {
  const settings = yield* AppConfig;
  return { ...(yield* status), webhook: settings.webhookUrl !== "" };
});

/** The cheap signature the phone polls to notice changes. */
export const pulse = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const backend = yield* ConvexBackend;
  return { ...(yield* backend.query(api.feed.pulse, {})), webhook: settings.webhookUrl !== "" };
});

/** When the agent was last seen. */
export const agentSeen = Effect.map(status, (info) => info.agent);

/** GET /api/feed: the cards with everything the app shows around them. */
export const feedPage = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const tokens = yield* XTokens;
  const { items, schedule, state, x } = yield* Effect.all(
    { items: cards, schedule: scheduleInfo, state: health, x: tokens.status },
    { concurrency: "unbounded" },
  );
  return {
    ...state,
    blobAccess: settings.blobAccess,
    captionMax: settings.captionMax,
    convexUrl: settings.convexUrl === "" ? null : settings.convexUrl,
    items,
    schedule,
    // Spread: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
    x: { ...x },
  };
});

/** Later (and its Undo): sends a card to the back of the feed. */
export const defer = Effect.fn("Feed.defer")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.feed.defer, { body }));
});

/** A page of skipped cards. */
export const skipped = Effect.fn("Feed.skipped")(function* (offset: number) {
  const backend = yield* ConvexBackend;
  return yield* backend.query(api.feed.skipped, { offset });
});

/** Puts a skipped card back at the top. */
export const restore = Effect.fn("Feed.restore")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.feed.restore, { id }));
});

/** A swipe: post (now, next slot or a picked time), edit request, skip, or undo. */
export const decide = Effect.fn("Feed.decide")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.mutation(api.feed.decide, { body, cfg: convexCfg(settings) }),
  );
});

/** One card with its decision, request and where it is now (Activity details). */
export const detail = Effect.fn("Feed.detail")(function* (target: DetailTarget) {
  const backend = yield* ConvexBackend;
  return yield* backend.query(api.feed.detail, target);
});

/** Agent upsert. New drafts and regenerated cards both ping the owner's devices; push failures never fail it. */
export const upsert = Effect.fn("Feed.upsert")(function* (items: Json | undefined) {
  const backend = yield* ConvexBackend;
  const result = yield* accepted(yield* backend.mutation(api.feed.upsert, { items }));
  yield* notifyNewDrafts(result.added);
  yield* notifyRevisions(result.landed);
  return result;
});

/** The agent says it is alive (with optional details for the status line). */
export const heartbeat = Effect.fn("Feed.heartbeat")(function* (info: JsonBody) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.feed.heartbeat, { info }));
});
