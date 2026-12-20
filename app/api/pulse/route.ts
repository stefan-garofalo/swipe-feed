import { ownerRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { pulse } from '@/lib/feed/items';

export const GET = ownerRoute(async (_req, db) => json(await pulse(db)));
