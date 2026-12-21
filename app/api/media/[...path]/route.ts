// Draft media, thumbnails and reference images, for the signed-in owner or the agent. The Blob store can stay private.
// Range requests are passed through so videos seek and play on iOS.
import type { GetCommandOptions } from "@vercel/blob";
import { agentFromRequest, ownerFromRequest } from "@/lib/auth";
import { env } from "@/lib/env";
import { bad, errorResponse } from "@/lib/http";
import { requireBlob, validKey } from "@/lib/media";

export const GET = async (req: Request, ctx: { params: Promise<{ path: string[] }> }) => {
  try {
    if (!ownerFromRequest(req) && !agentFromRequest(req)) {
      return bad("sign in required", 401);
    }
    const params = await ctx.params;
    const key = params.path.map(decodeURIComponent).join("/");
    if (!validKey(key)) {
      return bad("bad media path", 400);
    }
    requireBlob();
    const { get } = await import("@vercel/blob");
    const range = req.headers.get("range");
    const inm = req.headers.get("if-none-match");
    const options: GetCommandOptions = { access: env.blobAccess };
    if (inm) {
      options.ifNoneMatch = inm;
    }
    if (range) {
      options.headers = { range };
    }
    const r = await get(key, options);
    if (!r) {
      return new Response("not found", { status: 404 });
    }
    const h = new Headers({
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });
    for (const k of ["content-type", "content-length", "content-range", "etag", "last-modified"]) {
      const v = r.headers.get(k);
      if (v) {
        h.set(k, v);
      }
    }
    if (r.statusCode === 304) {
      return new Response(null, { headers: h, status: 304 });
    }
    return new Response(r.stream, {
      headers: h,
      status: r.headers.get("content-range") ? 206 : 200,
    });
  } catch (error) {
    return errorResponse(error);
  }
};
