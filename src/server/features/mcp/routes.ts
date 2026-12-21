// /api/mcp: Streamable HTTP MCP (JSON-RPC 2.0) for the content agent, Authorization: Bearer $AGENT_TOKEN.
import * as Effect from "effect/Effect";
import { json } from "../../platform/http/response";
import { agentRoute } from "../../platform/http/route";
import { handleMcp, PROTOCOL } from "./operations";
import { TOOL_NAMES } from "./tools";

export const mcpRoute = agentRoute((request: Request) => handleMcp(request));

/** Optional discovery for MCP clients that probe with GET. */
export const mcpInfoRoute = agentRoute(() =>
  Effect.succeed(
    json({
      endpoints: { rpc: "/api/mcp" },
      name: "swipe-feed",
      protocolVersion: PROTOCOL,
      tools: TOOL_NAMES,
      transport: "streamable-http",
    }),
  ),
);
