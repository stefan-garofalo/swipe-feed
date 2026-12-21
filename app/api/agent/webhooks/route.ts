import { api } from "@convex/_generated/api";
import { json } from "@/lib/http";
import { finite } from "@/lib/json";
import { agentRoute } from "@/lib/route";

/** Signed agent webhook deliveries, newest first: ?status=pending|delivered|failed|skipped&limit= */
export const GET = agentRoute(async (request, backend) => {
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const limit = Math.min(
    200,
    Math.max(1, Math.trunc(finite(url.searchParams.get("limit")) ?? 0) || 50),
  );
  const args = { limit };
  const deliveries = await backend.query(api.webhooks.list, status ? { ...args, status } : args);
  return json(deliveries);
});
