import { ConvexError } from "convex/values";
import { ConfigError } from "./backend";
import { parseJson, record } from "./json";
import type { Json, JsonRecord } from "./json";

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export const json = <T>(data: T, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { headers: { "cache-control": "no-store", ...headers }, status });
export const bad = (message: string, status = 400) => json({ error: message }, status);

/** A Convex result: `{error, status}` becomes that HTTP error, anything else is returned as JSON. */
export const respond = <T>(result: T) => {
  // new Object() boxes primitives and turns null into an empty object, so only a real result object has both fields.
  const box = new Object(result);
  if ("error" in box && "status" in box) {
    return bad(String(box.error), Number.isFinite(box.status) ? Number(box.status) : 400);
  }
  return json(result);
};

export const readBody = async (request: Request, limit = 64 * 1024): Promise<JsonRecord> => {
  const source = await request.text();
  if (source.length > limit) {
    throw new HttpError(413, "body too large");
  }
  try {
    return source ? record(parseJson(source)) : {};
  } catch {
    throw new HttpError(400, "body is not JSON");
  }
};

/** The message of anything thrown: its `message` when it has a non-empty one, else its string form. */
const thrownMessage = (cause: unknown) => {
  const box = new Object(cause);
  return "message" in box && box.message ? String(box.message) : String(cause);
};

export const errorResponse = (cause: unknown) => {
  if (cause instanceof HttpError) {
    return bad(cause.message, cause.status);
  }
  if (cause instanceof ConfigError) {
    return bad(cause.message, 503);
  }
  const message = cause instanceof ConvexError ? String(cause.data) : thrownMessage(cause);
  if (/CONVEX_SERVER_SECRET|server secret required/u.test(message)) {
    return bad(`Convex is not set up: ${message}`, 503);
  }
  console.error(cause);
  return bad(`server error: ${message}`, 500);
};

/** Links shown in the app: plain https URLs only (no javascript: or data: schemes). */
export const httpsUrl = (value: Json | undefined) => {
  const url = String(value ?? "").trim();
  return /^https:\/\/[^\s"'<>`]+$/u.test(url) ? url : null;
};
