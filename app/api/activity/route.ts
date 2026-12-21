import { agentSeen } from "@/lib/feed/items";
import { activity, scheduleInfo } from "@/lib/feed/requests";
import { json } from "@/lib/http";
import { ownerRoute } from "@/lib/route";

export const GET = ownerRoute(async (_request, backend) =>
  json({
    agent: await agentSeen(backend),
    requests: await activity(backend),
    schedule: await scheduleInfo(backend),
  }),
);
