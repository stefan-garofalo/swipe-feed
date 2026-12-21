import { api } from "@convex/_generated/api";
import { readBody, respond } from "@/lib/http";
import { agentRoute } from "@/lib/route";

/** {id}: send a failed or skipped delivery again, e.g. after fixing AGENT_WEBHOOK_URL or AGENT_WEBHOOK_SECRET. */
export const POST = agentRoute(async (request, backend) => {
  const body = await readBody(request);
  const result = await backend.mutation(api.webhooks.redeliver, { id: String(body.id ?? "") });
  return respond(result);
});
