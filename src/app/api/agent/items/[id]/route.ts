import { deleteItemRoute, getItemRoute, patchItemRoute } from "@/server/features/agent/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(getItemRoute);
export const PATCH = serve(patchItemRoute);
export const DELETE = serve(deleteItemRoute);
