import { mediaCommitRoute } from "@/server/features/media/server";
import { serve } from "@/server/platform/effect/runtime";

export const POST = serve(mediaCommitRoute);
