import { feedRoute } from "@/server/features/feed/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(feedRoute);
