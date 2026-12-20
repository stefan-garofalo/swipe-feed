import { agentRoute } from '@/lib/route';
import { bad, json } from '@/lib/http';
import { threadOut } from '@/lib/feed/common';
import { threadRow } from '@/lib/feed/threads';

export const GET = agentRoute<{ id: string }>(async (_req, db, p) => {
  const t = await threadRow(db, decodeURIComponent(p.id));
  return t ? json({ thread: await threadOut(db, t) }) : bad('unknown thread', 404);
});
