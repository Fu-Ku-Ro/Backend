import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import * as schema from './schema';

export { schema };
export * from './schema';

export type AppDb = PostgresJsDatabase<typeof schema>;
export type DbTransaction = Parameters<Parameters<AppDb['transaction']>[0]>[0];
export type DbExecutor = AppDb | DbTransaction;
