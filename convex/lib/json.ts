// Untyped values at the Convex boundary: request bodies, agent payloads, stored kv values, request and webhook
// payloads (every `v.any()`). Each is decoded with a Schema before the code branches on it. The field schemas read a
// value the way the app always has (`String(value ?? "")`, a list's strings, a finite number or null...), so a missing
// or wrongly typed field becomes its default instead of an error, and old clients keep working.
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

export type Json = Schema.Json;
export type JsonObject = Schema.JsonObject;

const isJson = Schema.is(Schema.Json);
export const isJsonObject = Schema.is(Schema.JsonObject);
export const isJsonList = Schema.is(Schema.Array(Schema.Json));

/** `String(value ?? "")` for every JSON value, cut to `max` characters. */
export const textOf = (value: Json | undefined, max = Number.MAX_SAFE_INTEGER): string => {
  if (value === null || value === undefined) {
    return "";
  }
  if (Predicate.isString(value)) {
    return value.slice(0, max);
  }
  if (Predicate.isNumber(value) || Predicate.isBoolean(value)) {
    return String(value).slice(0, max);
  }
  if (isJsonList(value)) {
    return value
      .map((entry) => textOf(entry))
      .join(",")
      .slice(0, max);
  }
  return "[object Object]".slice(0, max);
};

/** `String(value)` for every JSON value (null reads "null", a missing value "undefined"). */
export const stringOf = (value: Json | undefined) => {
  if (value === null) {
    return "null";
  }
  return value === undefined ? "undefined" : textOf(value);
};

/** Text, or null when the value is missing, null or empty. */
export const optionalTextOf = (value: Json | undefined, max = Number.MAX_SAFE_INTEGER) => {
  const text = textOf(value, max);
  return text === "" ? null : text;
};

/** The strings of a JSON list (other entries dropped). */
export const textsOf = (value: Json | undefined) =>
  isJsonList(value) ? value.filter(Predicate.isString) : [];

/** `Number(value)`: NaN for anything that is not a number or a numeric string. */
export const numberOf = (value: Json | undefined) =>
  value === undefined ? Number.NaN : Number(value);

/** A finite number (strings are parsed the way `Number()` does), or null. */
export const finiteOf = (value: Json | undefined) => {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const decoded = numberOf(value);
  return Number.isFinite(decoded) ? decoded : null;
};

/** The value as an object; anything else becomes an empty object. */
export const recordOf = (value: Json | undefined): JsonObject => (isJsonObject(value) ? value : {});

/** A field of a JSON object, or undefined when the value is not an object. */
export const fieldOf = (value: Json | undefined, key: string): Json | undefined =>
  isJsonObject(value) ? value[key] : undefined;

/** A string, or null for anything else. */
export const stringOrNull = (value: Json | undefined) => (Predicate.isString(value) ? value : null);

/**
 * A struct field that never fails: an absent key, or a value that is not JSON, reads as undefined, and `read` turns
 * what is there into the field's value.
 */
const loose = <S extends Schema.Top>(to: S, read: (value: Json | undefined) => S["Type"]) =>
  Schema.optionalKey(Schema.Unknown).pipe(
    Schema.decodeTo(Schema.toType(to), {
      decode: SchemaGetter.transformOptional((input) =>
        Option.some(read(Option.getOrUndefined(Option.filter(input, isJson)))),
      ),
      encode: SchemaGetter.forbidden(() => "decode only"),
    }),
  );

/** Any JSON value, or undefined when absent. */
export const Loose = loose(Schema.UndefinedOr(Schema.Json), (value) => value);
/** `String(value ?? "")`, cut to `max` characters. */
export const Text = (max = Number.MAX_SAFE_INTEGER) =>
  loose(Schema.String, (value) => textOf(value, max));

/** Anything that is not an object reads like `{}`, the way `body ?? {}` always did. */
const ObjectOrEmpty = Schema.Unknown.pipe(
  Schema.decodeTo(Schema.Record(Schema.String, Schema.Unknown), {
    decode: SchemaGetter.transform((input) => (Predicate.isObject(input) ? input : {})),
    encode: SchemaGetter.forbidden(() => "decode only"),
  }),
);

/** A struct of loose fields, read from any value. */
export const LooseStruct = <const Fields extends Schema.Struct.Fields>(fields: Fields) =>
  ObjectOrEmpty.pipe(Schema.decodeTo(Schema.Struct(fields)));

/** Decodes a `v.any()` value; the loose schemas above never fail, so a failure is a bug (a defect). */
export const decodeLoose = <S extends Schema.Decoder<unknown>>(schema: S) =>
  flow(Schema.decodeUnknownEffect(schema), Effect.orDie);

/** A stored `v.any()` value as JSON, or undefined when it is absent or not JSON. */
export const jsonOf = flow(Schema.decodeUnknownOption(Schema.Json), Option.getOrUndefined);
