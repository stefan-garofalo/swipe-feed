import { agentRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { agentClaim } from '@/lib/feed/requests';

export const POST = agentRoute(async (req, db) => agentClaim(db, await readBody(req)));
