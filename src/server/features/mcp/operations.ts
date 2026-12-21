// Minimal JSON-RPC 2.0 MCP over HTTP (no SDK): initialize, ping, tools/list and tools/call, one message or a batch.
// Each tool runs the same operation as the agent's REST route; a refused call answers an `isError` tool result inside
// a successful RPC envelope.
import type { Json, JsonObject } from "@convex/lib/json";
import { decodeLoose, isJsonList, isJsonObject, stringOf } from "@convex/lib/json";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { ConvexBackend } from "../../integrations/convex/backend";
import type { AppConfig } from "../../platform/config/app-config";
import { BadRequest, Rejected } from "../../platform/http/errors";
import type { RouteFailure } from "../../platform/http/errors";
import { bodyText } from "../../platform/http/request";
import { json } from "../../platform/http/response";
import type { ResponseBody } from "../../platform/http/response";
import { deleteItem, getItem, listItems, patchItem, queue, xStatus } from "../agent/operations";
import { listRejections, settleRejections } from "../rejections/operations";
import { pending, report } from "../requests/operations";
import type { XTokens } from "../x-account/tokens";
import { AckArgs, CallParams, IdArgs, ListArgs, RpcMessage, SettleArgs } from "./schemas";
import { TOOLS } from "./tools";

export const PROTOCOL = "2024-11-05";
const SERVER = { name: "swipe-feed", version: "1.0.0" };

/** Largest JSON-RPC request body accepted (one message or a whole batch). */
const MAX_BODY = 1024 * 1024;

/** What the tools need. */
export type ToolServices = AppConfig | ConvexBackend | XTokens;

const rpcResult = (id: Json, result: ResponseBody) => ({ id, jsonrpc: "2.0", result });
const rpcError = (id: Json, code: number, message: string) => ({
  error: { code, message },
  id,
  jsonrpc: "2.0",
});

const decodeJsonText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));
const decodeMessage = decodeLoose(RpcMessage);
const decodeCall = decodeLoose(CallParams);
const decodeId = decodeLoose(IdArgs);
const decodeList = decodeLoose(ListArgs);
const decodeSettle = decodeLoose(SettleArgs);
const decodeAck = decodeLoose(AckArgs);

type ListKey = "batch" | "limit" | "offset" | "status";

/** The filters of a list tool: every one that is set and not empty, as text. */
const filtersOf = <K extends ListKey>(args: JsonObject, keys: readonly K[]) =>
  Effect.map(decodeList(args), (decoded) => {
    const filters: Partial<Record<K, string>> = {};
    for (const key of keys) {
      const value = decoded[key];
      if (value !== undefined && value !== null && value !== "") {
        filters[key] = stringOf(value);
      }
    }
    return filters;
  });

/** A JSON object of the fields that are present. */
const present = (fields: Readonly<Record<string, Json | undefined>>): JsonObject =>
  Object.fromEntries(
    Object.entries(fields).filter((entry): entry is [string, Json] => entry[1] !== undefined),
  );

const idOf = (args: JsonObject) => Effect.map(decodeId(args), (decoded) => decoded.id);

const toolCall = (
  name: string,
  args: JsonObject,
): Effect.Effect<ResponseBody, RouteFailure, ToolServices> => {
  switch (name) {
    case "list_items": {
      return Effect.flatMap(filtersOf(args, ["batch", "status", "limit", "offset"]), listItems);
    }
    case "get_item": {
      return Effect.flatMap(idOf(args), getItem);
    }
    case "update_item": {
      const patch = Object.fromEntries(Object.entries(args).filter(([key]) => key !== "id"));
      return Effect.flatMap(idOf(args), (id) => patchItem(id, patch));
    }
    case "delete_item": {
      return Effect.flatMap(idOf(args), deleteItem);
    }
    case "list_queue": {
      return queue;
    }
    case "get_x_status": {
      return xStatus;
    }
    case "list_rejections": {
      return Effect.flatMap(filtersOf(args, ["status", "limit", "offset"]), listRejections);
    }
    case "settle_rejections": {
      return Effect.flatMap(decodeSettle(args), ({ ids, note }) =>
        settleRejections(present({ ids, note })),
      );
    }
    case "list_pending": {
      return pending;
    }
    case "ack_request": {
      return Effect.flatMap(decodeAck(args), ({ id, result, status }) =>
        report(present({ id, result, status })),
      );
    }
    default: {
      return Effect.fail(new Rejected({ message: `unknown tool: ${name}`, status: 404 }));
    }
  }
};

const textResult = (text: string, isError: boolean): ResponseBody =>
  isError
    ? { content: [{ text, type: "text" }], isError: true }
    : { content: [{ text, type: "text" }] };

const defectMessage = (cause: Cause.Cause<never>) => {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message !== "" ? error.message : String(error);
};

const callTool = Effect.fn("Mcp.callTool")(function* (id: Json, params: JsonObject) {
  const call = yield* decodeCall(params);
  const args = isJsonObject(call.arguments) ? call.arguments : params;
  if (call.name === "") {
    return rpcError(id, -32_602, "tools/call requires params.name");
  }
  return yield* toolCall(call.name, args).pipe(
    Effect.match({
      onFailure: (failure) =>
        // A missing setting reads as its message; a refusal as the JSON body its route answers.
        failure._tag === "ConfigMissing"
          ? textResult(failure.message, true)
          : textResult(JSON.stringify({ error: failure.message }), true),
      onSuccess: (payload) => ({
        content: [{ text: JSON.stringify(payload), type: "text" }],
        structuredContent: payload,
      }),
    }),
    Effect.catchCause((cause) =>
      Effect.as(Effect.logError("mcp tool failed", cause), textResult(defectMessage(cause), true)),
    ),
    Effect.map((result) => rpcResult(id, result)),
    Effect.annotateLogs({ tool: call.name }),
  );
});

/** One message: its answer, or none for a notification. */
const handleOne = Effect.fn("Mcp.message")(function* (message: Json) {
  const { id: given, jsonrpc, method, params: rawParams } = yield* decodeMessage(message);
  const id = given ?? null;
  if (jsonrpc !== "2.0" || !Predicate.isString(method)) {
    return Option.some(rpcError(id, -32_600, "Invalid Request"));
  }
  const params = isJsonObject(rawParams) ? rawParams : {};
  switch (method) {
    case "initialize": {
      return Option.some(
        rpcResult(id, {
          capabilities: { tools: {} },
          protocolVersion: PROTOCOL,
          serverInfo: SERVER,
        }),
      );
    }
    case "notifications/initialized":
    case "initialized": {
      return Option.none();
    }
    case "ping": {
      return Option.some(rpcResult(id, {}));
    }
    case "tools/list": {
      return Option.some(rpcResult(id, { tools: TOOLS }));
    }
    case "tools/call": {
      return Option.some(yield* callTool(id, params));
    }
    default: {
      return Option.some(rpcError(id, -32_601, `Method not found: ${method}`));
    }
  }
});

/** The request body as JSON: an empty or `null` body is an empty object; arrays stay arrays (batches). */
const readRpcBody = (request: Request) =>
  bodyText(request, MAX_BODY).pipe(
    Effect.flatMap((source) =>
      source === ""
        ? Effect.succeed<Json>({})
        : decodeJsonText(source).pipe(
            Effect.mapError(() => new BadRequest({ message: "body is not JSON" })),
          ),
    ),
    Effect.map((body) => body ?? {}),
  );

/** POST /api/mcp: one JSON-RPC object or a batch array. */
export const handleMcp = Effect.fn("Mcp.handle")(function* (request: Request) {
  const read = yield* Effect.result(readRpcBody(request));
  if (Result.isFailure(read)) {
    return json(rpcError(null, -32_700, read.failure.message));
  }
  const body = read.success;
  if (isJsonList(body)) {
    if (body.length === 0) {
      return json(rpcError(null, -32_600, "Empty batch"));
    }
    const replies = yield* Effect.forEach(body, handleOne, { concurrency: "unbounded" });
    // Batch: only messages that have an answer (notifications have none).
    return json(Arr.getSomes(replies));
  }
  if (!isJsonObject(body)) {
    return json(rpcError(null, -32_600, "Invalid Request"));
  }
  return Option.match(yield* handleOne(body), {
    onNone: () => new Response(null, { status: 204 }),
    onSome: (reply) => json(reply),
  });
});
