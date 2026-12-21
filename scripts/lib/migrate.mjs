// @ts-check
// One-off: copy the old Neon/Postgres data into Convex. Safe to re-run (rows are upserted by their own ids). The
// sealed X tokens move as they are, so keep the same SESSION_SECRET in Vercel and you stay connected to X.
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import postgres from "postgres";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CliFailure, messageOf } from "./failure.mjs";

/**
 * The Convex tables `migrate.importRows` takes (convex/migrate.ts). These references name the functions as strings
 * rather than through convex/_generated/api, so checking the CLI does not re-check the whole backend; keep them in
 * step with convex/migrate.ts.
 * @typedef {"decisions" | "items" | "kv" | "media" | "pushSubscriptions" | "rejectionReasons" | "requests" | "threads" | "xPosts"} Table
 */

/** @type {import("convex/server").FunctionReference<"mutation", "public", { rows: ReadonlyArray<{ [field: string]: unknown }>, secret: string, table: Table }, unknown>} */
const importRows = makeFunctionReference("migrate:importRows");

/** @type {import("convex/server").FunctionReference<"mutation", "public", { secret: string }, number>} */
const recountDecided = makeFunctionReference("migrate:recountDecided");

/** Postgres table → Convex table, in import order. */
/** @type {ReadonlyArray<readonly [string, Table]>} */
export const TABLES = [
  ["media", "media"],
  ["items", "items"],
  ["threads", "threads"],
  ["requests", "requests"],
  ["decisions", "decisions"],
  ["x_posts", "xPosts"],
  ["kv", "kv"],
  ["push_subscriptions", "pushSubscriptions"],
  ["rejection_reasons", "rejectionReasons"],
];

/** Rows per `migrate.importRows` call. */
const BATCH = 100;

/** A Postgres row as postgres.js returns it: column name → value. */
const SqlRows = Schema.Array(Schema.Record(Schema.String, Schema.Unknown));

/** The answer to `select to_regclass(...) as t`: `t` is null when the table does not exist. */
const RegclassRows = Schema.Array(Schema.Struct({ t: Schema.Unknown }));

/**
 * @param {string} name a snake_case column
 * @returns {string} its camelCase field
 */
const camel = (name) => name.replaceAll(/_[a-z]/gu, (match) => match.slice(1).toUpperCase());

/**
 * snake_case columns to camelCase fields, timestamps to epoch ms, SQL nulls kept (every nullable field allows null).
 * Items get `created` (now) and `alts` ([]) when they have none, and lose `decided` (recounted after the import); a
 * kv row with a null value gets `{}`.
 * @param {Table} table the Convex table
 * @param {{ readonly [column: string]: unknown }} row the Postgres row
 * @param {number} now epoch ms for a missing `created`
 * @returns {{ [field: string]: unknown }} the Convex row
 */
export const mapRow = (table, row, now) => {
  const fields = new Map(
    Object.entries(row).map(([column, value]) => [
      camel(column),
      value instanceof Date ? value.getTime() : value,
    ]),
  );
  if (table === "items") {
    if (fields.get("created") === null || fields.get("created") === undefined) {
      fields.set("created", now);
    }
    if (fields.get("alts") === null || fields.get("alts") === undefined) {
      fields.set("alts", []);
    }
    fields.delete("decided");
  }
  if (table === "kv" && fields.get("v") === null) {
    fields.set("v", {});
  }
  return Object.fromEntries(fields);
};

/**
 * @param {string} name a variable
 * @returns {Effect.Effect<string>} its value, "" when unset
 */
const env = (name) => Effect.orDie(Config.String(name).pipe(Config.withDefault("")));

/**
 * @param {string} name a variable the import needs
 * @returns {Effect.Effect<string, CliFailure>} its value; unset or empty fails with `set <name>`
 */
const required = (name) =>
  env(name).pipe(
    Effect.filterOrFail(
      (value) => value !== "",
      () => new CliFailure({ message: `set ${name}` }),
    ),
  );

/**
 * @template A
 * @param {() => PromiseLike<A>} step a call to Postgres or Convex
 * @returns {Effect.Effect<A, CliFailure>} its result; a rejection fails with its message
 */
const attempt = (step) =>
  Effect.tryPromise({ catch: (cause) => new CliFailure({ message: messageOf(cause) }), try: step });

/**
 * `npm run migrate:neon [-- --dry-run]`: copies every table, then recounts `items.decided`.
 * @param {boolean} dryRun read and map the rows but write nothing
 * @returns {Effect.Effect<void, CliFailure>} done when every table is copied
 */
export const migrate = (dryRun) =>
  Effect.scoped(
    Effect.gen(function* () {
      const databaseUrl = yield* required("DATABASE_URL");
      const plainUrl = yield* env("CONVEX_URL");
      const convexUrl = plainUrl === "" ? yield* required("NEXT_PUBLIC_CONVEX_URL") : plainUrl;
      const secret = yield* required("CONVEX_SERVER_SECRET");
      const sql = yield* Effect.acquireRelease(
        Effect.sync(() => postgres(databaseUrl, { max: 1, prepare: false })),
        (open) => Effect.promise(() => open.end()),
      );
      const client = new ConvexHttpClient(convexUrl);
      for (const [source, table] of TABLES) {
        const found = yield* attempt(
          () => sql`select to_regclass(${`public.${source}`}) as t`,
        ).pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(RegclassRows)),
          Effect.mapError((failure) => new CliFailure({ message: failure.message })),
        );
        const there = found[0]?.t;
        if (there === null || there === undefined || there === "") {
          yield* Console.log(`${source}: not in this database, skipped`);
        } else {
          const raw = yield* attempt(() => sql.unsafe(`select * from "${source}"`)).pipe(
            Effect.flatMap(Schema.decodeUnknownEffect(SqlRows)),
            Effect.mapError((failure) => new CliFailure({ message: failure.message })),
          );
          const now = yield* Clock.currentTimeMillis;
          const rows = raw.map((row) => mapRow(table, row, now));
          if (!dryRun) {
            yield* Effect.forEach(
              Array.chunksOf(rows, BATCH),
              (batch) => attempt(() => client.mutation(importRows, { rows: batch, secret, table })),
              { discard: true },
            );
          }
          yield* Console.log(
            `${source} -> ${table}: ${rows.length} row${rows.length === 1 ? "" : "s"}${dryRun ? " (dry run)" : ""}`,
          );
        }
      }
      if (!dryRun) {
        const recounted = yield* attempt(() => client.mutation(recountDecided, { secret }));
        yield* Console.log(`items.decided recomputed for ${recounted} items`);
      }
    }),
  );
