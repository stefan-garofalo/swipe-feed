// Owner taps Connect X: remember a PKCE verifier for this attempt, then send the browser to X to authorize.
import { ownerFromRequest } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { errorResponse } from '@/lib/http';
import { originOf, startConnect } from '@/lib/x/connect';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const home = originOf(req);
    if (!ownerFromRequest(req)) return Response.redirect(`${home}/login`, 303);
    const r = await startConnect(await getDb(), req);
    if ('error' in r) return Response.redirect(`${home}/?x=error&reason=${encodeURIComponent(r.error!)}`, 303);
    return new Response(null, { status: 303, headers: { location: r.url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  } catch (e) { return errorResponse(e); }
}
