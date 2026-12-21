import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { pushUnsubscribe } from "@/lib/push";

export const POST = ownerRoute(async (req, db) => pushUnsubscribe(db, await readBody(req)));
