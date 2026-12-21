// Streamable HTTP MCP (JSON-RPC 2.0). Authenticate with Authorization: Bearer $AGENT_TOKEN.
import { agentFromRequest } from "@/lib/auth";
import { getBackend } from "@/lib/backend";
import { bad, errorResponse } from "@/lib/http";
import { handleMcp, TOOL_NAMES } from "@/lib/mcp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const POST = async (request: Request) => {
  try {
    if (!agentFromRequest(request)) {
      return bad("agent token required", 401);
    }
    return await handleMcp(request, getBackend());
  } catch (error) {
    return errorResponse(error);
  }
};

/** Optional discovery for MCP clients that probe with GET. */
export const GET = (request: Request) => {
  if (!agentFromRequest(request)) {
    return bad("agent token required", 401);
  }
  return Response.json(
    {
      endpoints: { rpc: "/api/mcp" },
      name: "swipe-feed",
      protocolVersion: "2024-11-05",
      tools: TOOL_NAMES,
      transport: "streamable-http",
    },
    { headers: { "cache-control": "no-store" } },
  );
};
