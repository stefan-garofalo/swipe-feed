import { agentRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { agentThread } from '@/lib/feed/threads';

/** Create or replace a drafted thread: {id, title, batch, parts: [{num?, text}]} */
export const POST = agentRoute(async (req, db) => agentThread(db, await readBody(req, 512 * 1024)));
