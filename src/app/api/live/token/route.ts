import { liveTokenRoute } from "@/server/features/session/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(liveTokenRoute);
