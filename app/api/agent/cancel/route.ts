import { agentCancel } from "@/lib/feed/requests";
import { readBody } from "@/lib/http";
import { agentRoute } from "@/lib/route";

export const POST = agentRoute(async (request, backend) => {
  const body = await readBody(request);
  return agentCancel(backend, body.id);
});
