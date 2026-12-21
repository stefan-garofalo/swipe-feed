import { decideRoute } from "@/server/features/feed/server";
import { serve } from "@/server/platform/effect/runtime";

export const maxDuration = 300;
export const POST = serve(decideRoute);
