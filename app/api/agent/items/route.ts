import { agentRoute } from '@/lib/route';
import { readBody } from '@/lib/http';
import { upsertItems } from '@/lib/feed/items';

/** Create or update drafts: {items: [{id, num, batch, title, caption, alts, numbers, source, kind, aspect, media, thumb, version, quote}]} */
export const POST = agentRoute(async (req, db) => upsertItems(db, (await readBody(req, 4 * 1024 * 1024)).items ?? []));
