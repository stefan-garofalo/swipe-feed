import { after } from "next/server";
import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { decide } from "@/lib/feed/items";
import { followUp } from "@/lib/follow-up";

export const maxDuration = 300;

export const POST = ownerRoute(async (req, db) => {
  const res = await decide(db, await readBody(req));
  return followUp(res, db, after);
});
