import { webhooksRoute } from "@/server/features/agent/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(webhooksRoute);
