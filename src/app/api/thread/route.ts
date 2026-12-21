import { threadRoute } from "@/server/features/threads/server";
import { serve } from "@/server/platform/effect/runtime";

export const maxDuration = 300;
export const POST = serve(threadRoute);
