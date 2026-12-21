import { followUpRoute } from "@/server/features/publish/server";
import { serve } from "@/server/platform/effect/runtime";

export const maxDuration = 300;
export const POST = serve(followUpRoute);
