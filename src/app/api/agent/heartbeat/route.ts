import { heartbeatRoute } from "@/server/features/feed/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(heartbeatRoute);
