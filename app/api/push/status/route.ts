import { ownerRoute } from '@/lib/route';
import { pushStatus } from '@/lib/push';

/** ?endpoint=... → whether that subscription is stored; always includes configured + publicKey. */
export const GET = ownerRoute(async (req, db) => {
  const endpoint = new URL(req.url).searchParams.get('endpoint');
  return pushStatus(db, endpoint);
});
