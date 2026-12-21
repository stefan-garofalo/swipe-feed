import { after } from "next/server";
import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { requestAction } from "@/lib/feed/requests";
import { followUp } from "@/lib/follow-up";

export const maxDuration = 300;

export const POST = ownerRoute(async (req, db) => {
  const b = await readBody(req);
  const res = await requestAction(db, b);
  // Retry runs right away instead of waiting for the next cron tick.
  return b.action === "retry" && res.ok
    ? followUp(res, db, after, { publishId: String(b.id) })
    : res;
});
