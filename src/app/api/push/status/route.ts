import { statusRoute } from "@/server/features/push/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(statusRoute);
