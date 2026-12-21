import { unsubscribeRoute } from "@/server/features/push/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(unsubscribeRoute);
