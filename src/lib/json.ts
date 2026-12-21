// JSON values at the I/O boundary: request bodies, agent payloads, stored kv values. Every untyped value is decoded
// through these helpers into a named domain type before the app branches on it. Shared by Next.js and Convex.

export type Json = Json[] | boolean | number | string | null | JsonRecord;
export interface JsonRecord {
  [key: string]: Json | undefined;
}

export const isText = (value: Json | undefined): value is string => String(value) === value;
export const isNumber = (value: Json | undefined): value is number =>
  Number(value) === value && Number.isFinite(value);
export const isList = (value: Json | undefined): value is Json[] => Array.isArray(value);
export const isRecord = (value: Json | undefined): value is JsonRecord =>
  value !== null && value !== undefined && !Array.isArray(value) && Object(value) === value;

/** A field of a JSON object, or undefined when the value is not an object. */
export const field = (value: Json | undefined, key: string): Json | undefined =>
  isRecord(value) ? value[key] : undefined;

/** The value as an object; anything else becomes an empty object. */
export const record = (value: Json | undefined): JsonRecord => (isRecord(value) ? value : {});

/** Text the way the app has always read it: `String(value ?? "")`, cut to `max` characters. */
export const text = (value: Json | undefined, max = Number.MAX_SAFE_INTEGER) =>
  String(value ?? "").slice(0, max);

/** Text, or null when the value is missing, null or empty. */
export const optionalText = (value: Json | undefined, max = Number.MAX_SAFE_INTEGER) => {
  const decoded = value === null || value === undefined ? "" : text(value, max);
  return decoded || null;
};

/** The strings of a JSON list (other entries dropped). */
export const texts = (value: Json | undefined) => (isList(value) ? value.filter(isText) : []);

/** A finite number, or null. */
export const finite = (value: Json | undefined) => {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const decoded = Number(value);
  return Number.isFinite(decoded) ? decoded : null;
};

/** Parse a JSON string into a Json value (the only place JSON.parse output enters the app untyped). */
export const parseJson = (source: string): Json => {
  // SAFETY: JSON.parse only ever produces values of the Json union.
  const parsed = JSON.parse(source) as Json;
  return parsed;
};
