// /api/agent/items (list), /api/agent/items/[id], /api/agent/queue and /api/agent/webhooks[/redeliver].
import { finiteOf } from "@convex/lib/json";
import * as Effect from "effect/Effect";
import { decodeBody, readJsonBody, searchParams } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { agentRoute } from "../../platform/http/route";
import {
  deleteItem,
  getItem,
  listItems,
  patchItem,
  queue,
  redeliver,
  webhookDeliveries,
} from "./operations";
import type { ItemFilters } from "./operations";
import { RedeliverBody } from "./schemas";

interface ItemParams {
  readonly id: string;
}

/** The item id from the path, decoded once more the way the route always did. */
const itemId = (params: ItemParams) => Effect.sync(() => decodeURIComponent(params.id));

/** ?batch=&status=&limit=&offset= */
export const listItemsRoute = agentRoute((request: Request) => {
  const params = searchParams(request);
  const filters: Partial<Record<keyof ItemFilters, string>> = {};
  for (const key of ["batch", "limit", "offset", "status"] as const) {
    const value = params.get(key);
    if (value !== null && value !== "") {
      filters[key] = value;
    }
  }
  return Effect.map(listItems(filters), json);
});

export const getItemRoute = agentRoute((_request: Request, params: ItemParams) =>
  Effect.flatMap(itemId(params), getItem).pipe(Effect.map(json)),
);

/** Partial update of draft fields, quote, schedule, or decision. */
export const patchItemRoute = agentRoute((request: Request, params: ItemParams) =>
  Effect.gen(function* () {
    const id = yield* itemId(params);
    return json(yield* patchItem(id, yield* readJsonBody(request)));
  }),
);

/** Remove a draft (or skipped) item; refuses posted and in-flight posts. */
export const deleteItemRoute = agentRoute((_request: Request, params: ItemParams) =>
  Effect.flatMap(itemId(params), deleteItem).pipe(Effect.map(json)),
);

/** Queued/scheduled posts in chronological order with local slot times. */
export const queueRoute = agentRoute(() => Effect.map(queue, json));

/** Signed agent webhook deliveries, newest first: ?status=pending|delivered|failed|skipped&limit= (1..200, default 50) */
export const webhooksRoute = agentRoute((request: Request) => {
  const params = searchParams(request);
  const asked = Math.trunc(finiteOf(params.get("limit")) ?? 0);
  const limit = Math.min(200, Math.max(1, asked === 0 ? 50 : asked));
  return Effect.map(webhookDeliveries({ limit, status: params.get("status") }), json);
});

/** {id}: send a failed or skipped delivery again, e.g. after fixing AGENT_WEBHOOK_URL or AGENT_WEBHOOK_SECRET. */
export const redeliverRoute = agentRoute((request: Request) =>
  Effect.gen(function* () {
    const body = yield* decodeBody(RedeliverBody, request);
    return json(yield* redeliver(body.id));
  }),
);
