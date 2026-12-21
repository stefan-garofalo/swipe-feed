import { agentThreadRoute } from "@/server/features/threads/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(agentThreadRoute);
