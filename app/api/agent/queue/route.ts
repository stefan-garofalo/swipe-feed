import { agentRoute } from '@/lib/route';
import { agentQueue } from '@/lib/feed/agent-api';

/** Queued/scheduled posts in chronological order with Europe/Rome slot times. */
export const GET = agentRoute(async (_req, db) => agentQueue(db));
