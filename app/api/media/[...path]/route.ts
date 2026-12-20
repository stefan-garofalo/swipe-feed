// Draft media, thumbnails and reference images, for the signed-in owner or the agent. The Blob store can stay private.
// Range requests are passed through so videos seek and play on iOS.
import { agentFromRequest, ownerFromRequest } from '@/lib/auth';
import { env } from '@/lib/env';
import { bad, errorResponse } from '@/lib/http';
import { requireBlob, validKey } from '@/lib/media';

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  try {
    if (!ownerFromRequest(req) && !agentFromRequest(req)) return bad('sign in required', 401);
    const key = (await ctx.params).path.map(decodeURIComponent).join('/');
    if (!validKey(key)) return bad('bad media path', 400);
    requireBlob();
    const { get } = await import('@vercel/blob');
    const range = req.headers.get('range'), inm = req.headers.get('if-none-match');
    const r = await get(key, { access: env.blobAccess, ...(inm ? { ifNoneMatch: inm } : {}), ...(range ? { headers: { range } } : {}) });
    if (!r) return new Response('not found', { status: 404 });
    const h = new Headers({ 'cache-control': 'private, max-age=31536000, immutable', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' });
    for (const k of ['content-type', 'content-length', 'content-range', 'etag', 'last-modified']) { const v = r.headers.get(k); if (v) h.set(k, v); }
    if (r.statusCode === 304) return new Response(null, { status: 304, headers: h });
    return new Response(r.stream, { status: r.headers.get('content-range') ? 206 : 200, headers: h });
  } catch (e) { return errorResponse(e); }
}
