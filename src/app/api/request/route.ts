import { requestRoute } from "@/server/features/requests/server";
import { serve } from "@/server/platform/effect/runtime";

export const maxDuration = 300;
export const POST = serve(requestRoute);
