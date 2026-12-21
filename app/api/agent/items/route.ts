import { agentRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { upsertItems } from "@/lib/feed/items";
import { agentListItems } from "@/lib/feed/agent-api";

/** List drafts with decision/schedule/quote. Query: ?batch=&status=&limit=&offset= */
export const GET = agentRoute((req, db) => agentListItems(db, new URL(req.url)));

/** Create or update drafts: {items: [{id, num, batch, title, caption, alts, numbers, source, kind, aspect, media, thumb, version, quote}]} */
export const POST = agentRoute(async (req, db) => {
  const body = await readBody(req, 4 * 1024 * 1024);
  return upsertItems(db, body.items ?? []);
});
