import { statusRoute } from "@/server/features/x-account/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(statusRoute);
