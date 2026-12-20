import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { schema, type DB } from '@/lib/db';

/** A fresh in-memory Postgres with the real migrations applied. */
export async function testDb(): Promise<DB> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '../drizzle') });
  return db as unknown as DB;
}

export const body = async (r: Response) => ({ status: r.status, ...(await r.json()) });

/** 2026-12-21 is a Monday; Rome is UTC+1 in winter. */
export const rome = (day: string, hhmm: string, offset = '+01:00') => new Date(`${day}T${hhmm}:00${offset}`).getTime();
