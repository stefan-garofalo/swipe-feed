import { agentRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { agentThreadSplit } from '@/lib/feed/threads';

export const POST = agentRoute(async (req, db) => agentThreadSplit(db, await readBody(req)));
