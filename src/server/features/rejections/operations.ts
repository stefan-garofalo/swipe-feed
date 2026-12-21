// Rejection reasons as the routes use them (same API contract as PR #5). The rules live in convex/lib/rejections.ts.
import { api } from "@convex/_generated/api";
import * as Effect from "effect/Effect";
import { accepted, ConvexBackend } from "../../integrations/convex/backend";
import { AppConfig, convexCfg } from "../../platform/config/app-config";
import type { JsonBody } from "../../platform/http/request";

/** The optional filters of the agent's list, as given (status open|settled|all, default open). */
export interface RejectionFilters {
  readonly limit?: string;
  readonly offset?: string;
  readonly status?: string;
}

/** Owner: create or update the open reason on a skipped item, `{ itemId, reason }`. */
export const saveRejection = Effect.fn("Rejections.save")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  const settings = yield* AppConfig;
  return yield* accepted(
    yield* backend.mutation(api.rejections.save, { body, cfg: convexCfg(settings) }),
  );
});

/** Agent: the reasons with their item's context. */
export const listRejections = Effect.fn("Rejections.list")(function* (filters: RejectionFilters) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.query(api.rejections.list, filters));
});

/** Agent: `{ ids, note? }`; each id is a rejection id or an item id. */
export const settleRejections = Effect.fn("Rejections.settle")(function* (body: JsonBody) {
  const backend = yield* ConvexBackend;
  return yield* accepted(yield* backend.mutation(api.rejections.settle, { body }));
});
