// Route handler wrappers: auth, the Convex connection and error handling in one place.
import { agentFromRequest, ownerFromRequest, sameOrigin } from "./auth";
import { getBackend } from "./backend";
import type { Backend } from "./backend";
import { bad, errorResponse } from "./http";

interface Ctx<P> {
  params: Promise<P>;
}
type Handler<P> = (request: Request, backend: Backend, params: P) => Promise<Response> | Response;

const paramsOf = <P>(ctx: Ctx<P> | undefined): Promise<P> => {
  if (!ctx?.params) {
    // SAFETY: routes without dynamic segments declare P as an empty object.
    return Promise.resolve({} as P);
  }
  return ctx.params;
};

export const ownerRoute =
  <P = Record<string, never>>(handler: Handler<P>) =>
  async (request: Request, ctx: Ctx<P>) => {
    try {
      if (!ownerFromRequest(request)) {
        return bad("sign in required", 401);
      }
      if (request.method !== "GET" && request.method !== "HEAD" && !sameOrigin(request)) {
        return bad("cross-site request refused", 403);
      }
      return await handler(request, getBackend(), await paramsOf(ctx));
    } catch (error) {
      return errorResponse(error);
    }
  };

export const agentRoute =
  <P = Record<string, never>>(handler: Handler<P>) =>
  async (request: Request, ctx: Ctx<P>) => {
    try {
      if (!agentFromRequest(request)) {
        return bad("agent token required", 401);
      }
      return await handler(request, getBackend(), await paramsOf(ctx));
    } catch (error) {
      return errorResponse(error);
    }
  };
