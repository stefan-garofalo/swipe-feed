import { ownerRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { activity, scheduleInfo } from '@/lib/feed/requests';
import { agentSeen } from '@/lib/feed/items';

export const GET = ownerRoute(async (_req, db) => json({ requests: await activity(db), agent: await agentSeen(db), schedule: await scheduleInfo(db) }));
