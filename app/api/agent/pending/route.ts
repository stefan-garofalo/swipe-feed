import { agentRoute } from '@/lib/route';
import { agentPending } from '@/lib/feed/requests';

/** Edit and batch requests from the phone, oldest first. Posts and threads never show up here: the server publishes them. */
export const GET = agentRoute(async (_req, db) => agentPending(db));
