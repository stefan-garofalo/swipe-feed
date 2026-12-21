import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { reorder } from "@/lib/feed/requests";

export const POST = ownerRoute(async (req, db) => reorder(db, await readBody(req)));
