import { nextSlotRoute } from "@/server/features/schedule/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(nextSlotRoute);
