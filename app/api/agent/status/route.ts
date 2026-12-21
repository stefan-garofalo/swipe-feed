import { agentRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { agentStatus } from "@/lib/feed/requests";

/** Ack an edit or batch request: {id, status: working|sent|done|failed|queued, result?} */
export const POST = agentRoute(async (req, db) => agentStatus(db, await readBody(req)));
