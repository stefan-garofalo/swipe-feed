import { env } from "@/lib/env";
import { feed, health } from "@/lib/feed/items";
import { scheduleInfo } from "@/lib/feed/requests";
import { json } from "@/lib/http";
import { ownerRoute } from "@/lib/route";
import { connectionStatus } from "@/lib/x/token-store";

export const GET = ownerRoute(async (_request, backend) => {
  const [items, status, schedule, x] = await Promise.all([
    feed(backend),
    health(backend),
    scheduleInfo(backend),
    connectionStatus(backend),
  ]);
  return json({
    ...status,
    blobAccess: env.blobAccess,
    captionMax: env.captionMax,
    convexUrl: env.convexUrl || null,
    items,
    schedule,
    x,
  });
});
