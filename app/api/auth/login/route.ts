import { checkPasscode, makeSession, SESSION_COOKIE, sameOrigin } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { kvGet, kvSet } from '@/lib/feed/common';
import { bad, errorResponse, json } from '@/lib/http';
import { nowMs, sleep } from '@/lib/clock';

const WINDOW_MS = 15 * 60_000, MAX_FAILS = 10;

export async function POST(req: Request) {
  try {
    if (!sameOrigin(req)) return bad('cross-site request refused', 403);
    const ct = req.headers.get('content-type') || '';
    const passcode = ct.includes('json') ? String((await req.json().catch(() => ({}))).passcode ?? '') : String((await req.formData()).get('passcode') ?? '');
    const db = await getDb();
    const f = (await kvGet<{ n: number; since: number }>(db, 'login_fail'))?.v;
    const fails = f && nowMs() - f.since < WINDOW_MS ? f : { n: 0, since: nowMs() };
    if (fails.n >= MAX_FAILS) return bad('Too many wrong passcodes. Try again in 15 minutes.', 429);
    if (!checkPasscode(passcode)) {
      await kvSet(db, 'login_fail', { n: fails.n + 1, since: fails.since });
      await sleep(400);
      return bad('Wrong passcode', 401);
    }
    await kvSet(db, 'login_fail', { n: 0, since: nowMs() });
    const s = makeSession();
    const res = json({ ok: true });
    res.headers.append('set-cookie', `${SESSION_COOKIE}=${encodeURIComponent(s.value)}; Path=/; Expires=${s.expires.toUTCString()}; HttpOnly; Secure; SameSite=Lax`);
    return res;
  } catch (e) { return errorResponse(e); }
}
