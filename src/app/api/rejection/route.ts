import { rejectionRoute } from "@/server/features/rejections/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(rejectionRoute);
