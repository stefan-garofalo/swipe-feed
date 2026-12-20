import { ownerRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { saveSettings } from '@/lib/feed/requests';

export const POST = ownerRoute(async (req, db) => saveSettings(db, await readBody(req)));
