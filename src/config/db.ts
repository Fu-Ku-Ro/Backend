import { drizzle } from 'drizzle-orm/postgres-js';
import type { Sql } from 'postgres' with { 'resolution-mode': 'import' };
import { AppDb, schema } from '../db';
import { requireEnvVar } from './env';

let sqlClient: Sql | null = null;
let drizzleDb: AppDb | null = null;
let dbInitPromise: Promise<AppDb> | null = null;

/**
 * Returns the singleton Drizzle + Postgres client configured for Supabase Transaction Pooler.
 * Shares a single initialization promise to prevent duplicate pools during cold-start bursts.
 */
export async function getDb(): Promise<AppDb> {
  if (drizzleDb) {
    return drizzleDb;
  }

  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      try {
        const { default: postgres } = await import('postgres');
        const databaseUrl = requireEnvVar('DATABASE_URL');
        const client = postgres(databaseUrl, {
          prepare: false,
          max: 5,
          // Disable wire pipelining on Supabase Transaction Pooler (port 6543) so Promise.all queries never deadlock Supavisor
          max_pipeline: 1,
          idle_timeout: 20,
          connect_timeout: 10
        });
        sqlClient = client;
        drizzleDb = drizzle(client, { schema });
        return drizzleDb;
      } catch (error) {
        dbInitPromise = null;
        sqlClient = null;
        drizzleDb = null;
        throw error;
      }
    })();
  }

  return dbInitPromise;
}

/**
 * Gracefully closes pooled PostgreSQL connections on shutdown or test teardown.
 */
export async function closeDb(): Promise<void> {
  const client = sqlClient;
  sqlClient = null;
  drizzleDb = null;
  dbInitPromise = null;
  if (client) {
    await client.end({ timeout: 5 });
  }
}
