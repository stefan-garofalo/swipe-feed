// Request bodies of the agent's item and webhook routes. A patch body passes through as JSON (Convex decodes it).
import { LooseStruct, Text } from "@convex/lib/json";

/** POST /api/agent/webhooks/redeliver. */
export const RedeliverBody = LooseStruct({ id: Text() });
