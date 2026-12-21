// JSON-RPC messages and MCP tool arguments, read the way the endpoint always read them: a field that is missing or of
// another type reads as absent (or `String(value ?? "")` for ids), and the tool's rule then refuses it.
import { Loose, LooseStruct, Text } from "@convex/lib/json";

/** One JSON-RPC 2.0 message (anything that is not an object reads as `{}`, an Invalid Request). */
export const RpcMessage = LooseStruct({ id: Loose, jsonrpc: Loose, method: Loose, params: Loose });

/** tools/call params. */
export const CallParams = LooseStruct({ arguments: Loose, name: Text() });

/** get_item, update_item, delete_item. */
export const IdArgs = LooseStruct({ id: Text() });

/** list_items and list_rejections filters (the set ones are passed on as text). */
export const ListArgs = LooseStruct({ batch: Loose, limit: Loose, offset: Loose, status: Loose });

export const SettleArgs = LooseStruct({ ids: Loose, note: Loose });

export const AckArgs = LooseStruct({ id: Loose, result: Loose, status: Loose });
