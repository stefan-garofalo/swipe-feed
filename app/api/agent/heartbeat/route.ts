import { agentRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { heartbeat } from "@/lib/feed/items";

export const POST = agentRoute(async (req, db) => heartbeat(db, await readBody(req, 8 * 1024)));
