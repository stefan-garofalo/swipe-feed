// Route handler wrappers: auth, database and error handling in one place.
import { agentFromRequest, ownerFromRequest, sameOrigin } from './auth';
import { getDb, type DB } from './db';
import { bad, errorResponse } from './http';

type Ctx<P> = { params: Promise<P> };
type Handler<P> = (req: Request, db: DB, params: P) => Promise<Response> | Response;

export function ownerRoute<P = {}>(fn: Handler<P>) {
  return async (req: Request, ctx: Ctx<P>) => {
    try {
      if (!ownerFromRequest(req)) return bad('sign in required', 401);
      if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return bad('cross-site request refused', 403);
      return await fn(req, await getDb(), await (ctx?.params ?? Promise.resolve({} as P)));
    } catch (e) { return errorResponse(e); }
  };
}

export function agentRoute<P = {}>(fn: Handler<P>) {
  return async (req: Request, ctx: Ctx<P>) => {
    try {
      if (!agentFromRequest(req)) return bad('agent token required', 401);
      return await fn(req, await getDb(), await (ctx?.params ?? Promise.resolve({} as P)));
    } catch (e) { return errorResponse(e); }
  };
}
