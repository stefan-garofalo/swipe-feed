import { defineConfig } from 'drizzle-kit';

// DATABASE_URL (Neon / any Postgres) or POSTGRES_URL (what the Vercel Postgres integration sets).
// Migrations should use a direct (non-pooled) URL when you have one: DATABASE_URL_UNPOOLED / POSTGRES_URL_NON_POOLING.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DATABASE_URL || process.env.POSTGRES_URL || '';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/lib/db/schema.ts',
  out: './drizzle',
  dbCredentials: { url },
  strict: true,
  verbose: true,
});
