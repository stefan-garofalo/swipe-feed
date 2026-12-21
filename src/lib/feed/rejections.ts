// Rejection reasons, as the routes use them. Same API contract as PR #5; the rules live in convex/lib/rejections.ts.
import { api } from "../../../convex/_generated/api";
import { cfg } from "../backend";
import type { Backend } from "../backend";
import { respond } from "../http";
import type { JsonRecord } from "../json";

/** Owner: POST /api/rejection {itemId, reason}. */
export const saveRejection = async (backend: Backend, body: JsonRecord) =>
  respond(await backend.mutation(api.rejections.save, { body, cfg: cfg() }));

const param = (url: URL, key: string) => url.searchParams.get(key) ?? undefined;

/** The optional filters of GET /api/agent/rejections, as given in the query string. */
interface RejectionFilters {
  limit?: string;
  offset?: string;
  status?: string;
}

/** Agent: GET /api/agent/rejections?status=open|settled|all (default open)&limit=&offset= */
export const agentListRejections = async (backend: Backend, url: URL) => {
  const args: RejectionFilters = {};
  for (const key of ["limit", "offset", "status"] as const) {
    const value = param(url, key);
    if (value !== undefined) {
      args[key] = value;
    }
  }
  return respond(await backend.query(api.rejections.list, args));
};

/** Agent: POST /api/agent/rejections/settle {ids, note?}; each id is a rejection id or an item id. */
export const agentSettleRejections = async (backend: Backend, body: JsonRecord) =>
  respond(await backend.mutation(api.rejections.settle, { body }));
