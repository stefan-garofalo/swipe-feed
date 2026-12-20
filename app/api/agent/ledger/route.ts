import { agentRoute } from '@/lib/route';
import { ledger } from '@/lib/feed/requests';

/** What went out to X, keyed like the old posted-ledger.json, for analytics/lib/from_feed.py. */
export const GET = agentRoute(async (_req, db) => ledger(db));
