import { reorderRoute } from "@/server/features/requests/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(reorderRoute);
