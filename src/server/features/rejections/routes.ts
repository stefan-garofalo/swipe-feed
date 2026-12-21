// /api/rejection (the owner) and /api/agent/rejections, /api/agent/rejections/settle (the agent).
import * as Effect from "effect/Effect";
import { readJsonBody, searchParams } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import { agentRoute, ownerRoute } from "../../platform/http/route";
import { listRejections, saveRejection, settleRejections } from "./operations";
import type { RejectionFilters } from "./operations";

/** POST { itemId, reason }: create or update an open rejection reason on a skipped item. */
export const rejectionRoute = ownerRoute((request: Request) =>
  Effect.flatMap(readJsonBody(request), saveRejection).pipe(Effect.map(json)),
);

/** GET ?status=open|settled|all (default open)&limit=&offset= */
export const agentRejectionsRoute = agentRoute((request: Request) => {
  const params = searchParams(request);
  const filters: Partial<Record<keyof RejectionFilters, string>> = {};
  for (const key of ["limit", "offset", "status"] as const) {
    const value = params.get(key);
    if (value !== null) {
      filters[key] = value;
    }
  }
  return Effect.map(listRejections(filters), json);
});

/** POST { ids: string[], note?: string }; each id may be a rejection reason id or an item id. */
export const settleRoute = agentRoute((request: Request) =>
  Effect.flatMap(readJsonBody(request), settleRejections).pipe(Effect.map(json)),
);
