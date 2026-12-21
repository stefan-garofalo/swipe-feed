import { redeliverRoute } from "@/server/features/agent/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(redeliverRoute);
