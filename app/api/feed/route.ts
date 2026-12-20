import { ownerRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { env } from '@/lib/env';
import { feed, health, openCounts } from '@/lib/feed/items';
import { scheduleInfo } from '@/lib/feed/requests';
import { connectionStatus } from '@/lib/x/token-store';

export const GET = ownerRoute(async (_req, db) => {
  const [items, h, counts, schedule, x] = await Promise.all([feed(db), health(db), openCounts(db), scheduleInfo(db), connectionStatus(db)]);
  return json({ items, ...h, ...counts, captionMax: env.captionMax, blobAccess: env.blobAccess, schedule, x });
});
