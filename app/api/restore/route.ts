import { ownerRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { restore } from '@/lib/feed/items';

export const POST = ownerRoute(async (req, db) => restore(db, await readBody(req)));
