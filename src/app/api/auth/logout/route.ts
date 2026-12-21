import { logoutRoute } from "@/server/features/session/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(logoutRoute);
