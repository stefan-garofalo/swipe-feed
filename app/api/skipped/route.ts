import { ownerRoute } from '@/lib/route';
import { skipped } from '@/lib/feed/items';

export const GET = ownerRoute(async (req, db) => skipped(db, new URL(req.url)));
