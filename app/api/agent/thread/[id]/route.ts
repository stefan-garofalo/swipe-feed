import { agentThreadGet } from "@/lib/feed/threads";
import { agentRoute } from "@/lib/route";

export const GET = agentRoute<{ id: string }>((_request, backend, params) =>
  agentThreadGet(backend, decodeURIComponent(params.id)),
);
