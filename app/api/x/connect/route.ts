// Owner taps Connect X: remember a PKCE verifier for this attempt, then send the browser to X to authorize.
import { ownerFromRequest } from "@/lib/auth";
import { getBackend } from "@/lib/backend";
import { errorResponse } from "@/lib/http";
import { originOf, startConnect } from "@/lib/x/connect";

export const dynamic = "force-dynamic";

export const GET = async (request: Request) => {
  try {
    const home = originOf(request);
    if (!ownerFromRequest(request)) {
      return Response.redirect(`${home}/login`, 303);
    }
    const result = await startConnect(getBackend(), request);
    if ("error" in result) {
      return Response.redirect(
        `${home}/?x=error&reason=${encodeURIComponent(result.error ?? "")}`,
        303,
      );
    }
    return new Response(null, {
      headers: {
        "cache-control": "no-store",
        location: result.url,
        "referrer-policy": "no-referrer",
      },
      status: 303,
    });
  } catch (error) {
    return errorResponse(error);
  }
};
