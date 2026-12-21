import { api } from "@convex/_generated/api";
import { json } from "@/lib/http";
import { agentRoute } from "@/lib/route";

/** Every stored media key, so the CLI uploads only what changed. */
export const GET = agentRoute(async (_request, backend) =>
  json({ keys: await backend.query(api.media.keys, {}) }),
);
