import { mcpInfoRoute, mcpRoute } from "@/server/features/mcp/server";
import { serve } from "@/server/platform/effect/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const GET = serve(mcpInfoRoute);
export const POST = serve(mcpRoute);
