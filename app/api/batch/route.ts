import { after } from "next/server";
import { newBatch } from "@/lib/feed/requests";
import { followUp } from "@/lib/follow-up";
import { readBody } from "@/lib/http";
import { ownerRoute } from "@/lib/route";

export const POST = ownerRoute(async (request, backend) =>
  followUp(await newBatch(backend, await readBody(request)), backend, after),
);
