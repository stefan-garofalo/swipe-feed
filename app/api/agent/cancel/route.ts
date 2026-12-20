import { agentRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { requestAction } from '@/lib/feed/requests';

export const POST = agentRoute(async (req, db) => requestAction(db, { id: (await readBody(req)).id, action: 'cancel' }));
