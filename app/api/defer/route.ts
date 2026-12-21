import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { defer } from "@/lib/feed/items";

export const POST = ownerRoute(async (req, db) => defer(db, await readBody(req)));
