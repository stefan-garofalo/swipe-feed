import { requestStatusRoute } from "@/server/features/requests/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(requestStatusRoute);
