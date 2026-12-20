import { agentRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { agentDeleteItem, agentItem, agentPatchItem } from '@/lib/feed/agent-api';

export const GET = agentRoute<{ id: string }>(async (_req, db, p) => agentItem(db, decodeURIComponent(p.id)));

export const PATCH = agentRoute<{ id: string }>(async (req, db, p) =>
  agentPatchItem(db, decodeURIComponent(p.id), await readBody(req)));

export const DELETE = agentRoute<{ id: string }>(async (_req, db, p) =>
  agentDeleteItem(db, decodeURIComponent(p.id)));
