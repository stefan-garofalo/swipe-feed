import { settingsRoute } from "@/server/features/schedule/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(settingsRoute);
