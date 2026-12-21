import { threadGetRoute } from "@/server/features/threads/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(threadGetRoute);
