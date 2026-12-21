import { agentRoute } from '@/lib/route';
import { agentListRejections } from '@/lib/feed/rejections';

/** GET /api/agent/rejections?status=open|settled|all (default open) */
export const GET = agentRoute(async (req, db) => agentListRejections(db, new URL(req.url)));
