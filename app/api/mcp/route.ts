// Streamable HTTP MCP (JSON-RPC 2.0). Authenticate with Authorization: Bearer $AGENT_TOKEN.
import { agentFromRequest } from '@/lib/auth';
import { getDb } from '@/lib/db';
import { bad, errorResponse } from '@/lib/http';
import { handleMcp } from '@/lib/mcp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function mcp(req: Request) {
  try {
    if (!agentFromRequest(req)) return bad('agent token required', 401);
    return await handleMcp(req, await getDb());
  } catch (e) { return errorResponse(e); }
}

export const POST = mcp;

/** Optional discovery for MCP clients that probe with GET. */
export const GET = async (req: Request) => {
  if (!agentFromRequest(req)) return bad('agent token required', 401);
  return Response.json({
    name: 'swipe-feed',
    transport: 'streamable-http',
    protocolVersion: '2024-11-05',
    endpoints: { rpc: '/api/mcp' },
    tools: ['list_items', 'get_item', 'update_item', 'delete_item', 'list_queue', 'get_x_status'],
  }, { headers: { 'cache-control': 'no-store' } });
};
