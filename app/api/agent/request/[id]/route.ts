import { agentRoute } from '@/lib/route';
import { requestStatus } from '@/lib/feed/requests';

export const GET = agentRoute<{ id: string }>(async (_req, db, p) => requestStatus(db, decodeURIComponent(p.id)));
