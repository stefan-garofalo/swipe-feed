// X sends the browser back here. The one-time state (stored server-side by /api/x/connect) proves the owner started it,
// so this also works when an iPhone home-screen app finishes the sign-in in Safari, where the session cookie isn't.
import { getDb } from '@/lib/db';
import { finishConnect, originOf } from '@/lib/x/connect';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const home = originOf(req);
  let to: string;
  try {
    const r = await finishConnect(await getDb(), new URL(req.url).searchParams, { base: process.env.X_API_BASE || undefined });
    to = 'error' in r ? `${home}/?x=error&reason=${encodeURIComponent(r.error)}` : `${home}/?x=connected&as=${encodeURIComponent(r.username)}`;
  } catch (e) {
    console.error('x callback', e);
    to = `${home}/?x=error&reason=${encodeURIComponent((e as Error).message.slice(0, 200))}`;
  }
  return new Response(null, { status: 303, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
