// The agent's read/write access to drafts, decisions, the posting queue and its signed webhook deliveries (Bearer
// AGENT_TOKEN). Shared by the REST routes and the MCP tools. The rules live in convex/lib/agent.ts.
import { api } from "@convex/_generated/api";
import * as Effect from "effect/Effect";
import { accepted, ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { JsonBody } from "../../platform/http/request";
import { XTokens } from "../x-account/tokens";

/** The optional filters of the item list, as given (each set and not empty). */
export interface ItemFilters {
  readonly batch?: string;
  readonly limit?: string;
  readonly offset?: string;
  readonly status?: string;
}

/** Drafts with decision, caption, quote, scheduled slot and posted status. */
export const listItems = Effect.fn("Agent.listItems")(function* (filters: ItemFilters) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.query(api.agent.list, { ...filters, timeZone: settings.window.timeZone }),
  );
});

/** One item in full (fields, quote, decision, scheduled slot, request status). */
export const getItem = Effect.fn("Agent.getItem")(function* (id: string) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.query(api.agent.get, { id, timeZone: settings.window.timeZone }),
  );
});

/** Partial update of draft fields, quote, schedule, or decision. */
export const patchItem = Effect.fn("Agent.patchItem")(function* (id: string, body: JsonBody) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.mutation(api.agent.patch, { body, cfg: convexCfg(settings), id }),
  );
});

/** Removes a draft (or skipped) item; refuses posted and in-flight posts. */
export const deleteItem = Effect.fn("Agent.deleteItem")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.agent.remove, { id }));
});

/** Queued and scheduled posts in time order, with local slot times. */
export const queue = Effect.gen(function* () {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.query(api.agent.queue, { timeZone: settings.window.timeZone }),
  );
});

/** The X account connection (connected, username, dry run, media scope). */
export const xStatus = Effect.gen(function* () {
  const settings = yield* AppConfig;
  const tokens = yield* XTokens;
  // Spread: an interface has no index signature, its copy's anonymous type does (see ResponseBody).
  return { ok: true, timeZone: settings.window.timeZone, x: { ...(yield* tokens.status) } };
});

/** Signed agent webhook deliveries, newest first. */
export const webhookDeliveries = Effect.fn("Agent.webhookDeliveries")(function* (filter: {
  readonly limit: number;
  readonly status: string | null;
}) {
  const backend = yield* ConvexBackend;
  const args = { limit: filter.limit };
  return yield* backend.query(
    api.webhooks.list,
    filter.status === null || filter.status === "" ? args : { ...args, status: filter.status },
  );
});

/** Sends a failed or skipped delivery again. */
export const redeliver = Effect.fn("Agent.redeliver")(function* (id: string) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.webhooks.redeliver, { id }));
});
