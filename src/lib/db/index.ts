import type { PgDatabase } from 'drizzle-orm/pg-core';
import * as schema from './schema';

export { schema };
// Both drivers (postgres.js in production, PGlite in tests) produce a PgDatabase over this schema.
export type DB = PgDatabase<any, typeof schema>;

let current: DB | null = null;

export function databaseUrl(): string {
  return process.env.DATABASE_URL || process.env.POSTGRES_URL || '';
}

export async function getDb(): Promise<DB> {
  if (current) return current;
  const url = databaseUrl();
  if (!url) throw new ConfigError('DATABASE_URL (or POSTGRES_URL) is not set');
  const [{ drizzle }, { default: postgres }] = await Promise.all([import('drizzle-orm/postgres-js'), import('postgres')]);
  // One connection per function instance; prepare:false keeps it compatible with pooled (pgbouncer) URLs from Neon / Vercel Postgres.
  const client = postgres(url, { max: 1, prepare: false, idle_timeout: 20, connect_timeout: 10 });
  current = drizzle(client, { schema }) as unknown as DB;
  return current;
}

/** Tests swap in an in-memory database. */
export function setDb(db: DB | null) { current = db; }

export class ConfigError extends Error {}
