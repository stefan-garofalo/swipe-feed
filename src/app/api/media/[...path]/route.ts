import { mediaFileRoute } from "@/server/features/media/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(mediaFileRoute);
