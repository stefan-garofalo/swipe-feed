// Vercel Cron (vercel.json) calls this with Authorization: Bearer $CRON_SECRET.
import { cronPublishRoute } from "@/server/features/publish/server";
import { serve } from "@/server/platform/effect/runtime";

export const maxDuration = 300;
export const dynamic = "force-dynamic";
export const GET = serve(cronPublishRoute);
export const POST = serve(cronPublishRoute);
