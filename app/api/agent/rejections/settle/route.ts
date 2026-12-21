import { agentRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { agentSettleRejections } from "@/lib/feed/rejections";

/**
 * POST { ids: string[], note?: string }
 * Each id may be a rejection reason id or an item id.
 */
export const POST = agentRoute(async (req, db) => agentSettleRejections(db, await readBody(req)));
