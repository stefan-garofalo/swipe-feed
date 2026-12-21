// Vercel Cron (vercel.json) calls this with Authorization: Bearer $CRON_SECRET.
// Publishes due posts and threads, recovers runs that died mid-flight, and retries webhook relays.
import { cronFromRequest } from "@/lib/auth";
import { nowMs } from "@/lib/clock";
import { bad, errorResponse, json } from "@/lib/http";
import { deps, publishDue } from "@/lib/publish";
import { relayPending } from "@/lib/webhook";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const run = async (request: Request) => {
  try {
    if (!cronFromRequest(request)) {
      return bad("cron secret required", 401);
    }
    const start = nowMs();
    const publish = deps();
    const [ran, relayed] = await Promise.all([
      publishDue(publish, { deadline: start + 270_000 }),
      relayPending(publish.backend),
    ]);
    return json({ dryRun: publish.x.dryRun, ms: nowMs() - start, ok: true, ran, relayed });
  } catch (error) {
    return errorResponse(error);
  }
};

export const GET = run;
export const POST = run;
