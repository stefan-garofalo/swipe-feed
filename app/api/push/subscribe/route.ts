import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { pushSubscribe } from "@/lib/push";

export const POST = ownerRoute(async (req, db) => pushSubscribe(db, await readBody(req)));
