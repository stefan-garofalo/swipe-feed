import { detail } from "@/lib/feed/items";
import { ownerRoute } from "@/lib/route";

/** ?itemId= | ?requestId= | ?threadId= : one card with its decision, request and where it is now (Activity details). */
export const GET = ownerRoute((request, backend) => detail(backend, new URL(request.url)));
