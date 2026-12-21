import { ownerRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { saveRejection } from '@/lib/feed/rejections';

/** POST { itemId, reason } — create or update an open rejection reason on a skipped item. */
export const POST = ownerRoute(async (req, db) => saveRejection(db, await readBody(req)));
