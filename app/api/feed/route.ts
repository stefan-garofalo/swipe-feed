import { ownerRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { env } from '@/lib/env';
import { feed, health, openCounts } from '@/lib/feed/items';
import { scheduleInfo } from '@/lib/feed/requests';

export const GET = ownerRoute(async (_req, db) => {
  const [items, h, counts, schedule] = await Promise.all([feed(db), health(db), openCounts(db), scheduleInfo(db)]);
  return json({ items, ...h, ...counts, captionMax: env.captionMax, blobAccess: env.blobAccess, schedule });
});
