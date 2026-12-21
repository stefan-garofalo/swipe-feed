import { agentRejectionsRoute } from "@/server/features/rejections/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(agentRejectionsRoute);
