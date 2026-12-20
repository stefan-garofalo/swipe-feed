import { agentRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { media } from '@/lib/db/schema';

/** Every stored media key, so the CLI uploads only what changed. */
export const GET = agentRoute(async (_req, db) => json({ keys: (await db.select({ key: media.key }).from(media)).map(r => r.key) }));
