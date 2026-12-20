import { ownerRoute } from '@/lib/route';
import { json } from '@/lib/http';
import { connectionStatus } from '@/lib/x/token-store';

export const GET = ownerRoute(async (_req, db) => json(await connectionStatus(db)));
