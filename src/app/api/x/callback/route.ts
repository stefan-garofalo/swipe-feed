import { callbackRoute } from "@/server/features/x-account/server";
import { serve } from "@/server/platform/effect/runtime";

export const dynamic = "force-dynamic";
export const GET = serve(callbackRoute);
