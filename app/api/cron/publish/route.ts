// Vercel Cron (vercel.json, every 5 minutes) calls this with Authorization: Bearer $CRON_SECRET.
// Publishes due posts and threads, recovers runs that died mid-flight, and retries webhook relays.
import { cronFromRequest } from '@/lib/auth';
import { bad, errorResponse, json } from '@/lib/http';
import { deps, publishDue } from '@/lib/publish';
import { relayPending } from '@/lib/webhook';
import { nowMs } from '@/lib/clock';

export const maxDuration = 300;
export const dynamic = 'force-dynamic';

async function run(req: Request) {
  try {
    if (!cronFromRequest(req)) return bad('cron secret required', 401);
    const start = nowMs(), d = await deps();
    const [ran, relayed] = await Promise.all([publishDue(d, { deadline: start + 270_000 }), relayPending(d.db)]);
    return json({ ok: true, dryRun: d.x.dryRun, ran, relayed, ms: nowMs() - start });
  } catch (e) { return errorResponse(e); }
}
export const GET = run;
export const POST = run;
