import { listItemsRoute } from "@/server/features/agent/server";
import { upsertRoute } from "@/server/features/feed/server";
import { serve } from "@/server/platform/effect/runtime";

export const GET = serve(listItemsRoute);
export const POST = serve(upsertRoute);
