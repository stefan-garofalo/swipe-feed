import { after } from "next/server";
import { ownerRoute } from "@/lib/route";
import { readBody } from "@/lib/http";
import { threadAction } from "@/lib/feed/threads";
import { followUp } from "@/lib/follow-up";

export const maxDuration = 300;

export const POST = ownerRoute(async (req, db) =>
  followUp(await threadAction(db, await readBody(req, 512 * 1024)), db, after),
);
