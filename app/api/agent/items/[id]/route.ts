import { agentRoute } from '@/lib/route';
import { agentItem } from '@/lib/feed/items';

export const GET = agentRoute<{ id: string }>(async (_req, db, p) => agentItem(db, decodeURIComponent(p.id)));
