import fs from 'node:fs';
import path from 'node:path';
import { getTableName, isTable } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema';

const EXPECTED_TABLES = [
  'plan_tier_configs',
  'users',
  'fcm_tokens',
  'user_api_keys',
  'shared_spaces',
  'space_memberships',
  'invite_codes',
  'invite_code_attempts',
  'wallets',
  'wallet_transfers',
  'wallet_balance_adjustments',
  'categories',
  'member_category_permissions',
  'budgeting_rules',
  'budgeting_rule_lines',
  'monthly_category_budgets',
  'recurring_schedules',
  'transactions',
  'transaction_budget_allocations',
  'recurring_execution_logs',
  'debt_loan_parties',
  'debt_loan_contracts',
  'debt_loan_events',
  'debt_loan_event_allocations',
  'asset_holdings',
  'asset_trades',
  'monthly_summary_snapshots',
  'notifications',
  'notification_recipients',
  'ai_ingestion_logs',
  'space_job_idempotency',
  'job_execution_logs'
] as const;

describe('Drizzle 32-table schema and SQL migrations (docs/05-database-design.md)', () => {
  it('exports all 32 canonical PostgreSQL tables from src/db/schema/index.ts', () => {
    const exportedTableNames = Object.values(schema)
      .filter((value) => isTable(value))
      .map((table) => getTableName(table));

    expect(exportedTableNames.length).toBe(32);
    for (const tableName of EXPECTED_TABLES) {
      expect(exportedTableNames).toContain(tableName);
    }
  });

  it('generates SQL migrations with 32 tables, 32 RLS deny-all statements, tier seed, and zero triggers', () => {
    const migrationsDir = path.resolve(process.cwd(), 'src/db/migrations');
    expect(fs.existsSync(migrationsDir)).toBe(true);

    const sqlFiles = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort();
    expect(sqlFiles.length).toBeGreaterThanOrEqual(2);

    const combinedSql = sqlFiles.map((file) => fs.readFileSync(path.join(migrationsDir, file), 'utf8')).join('\n');

    const createTableMatches = combinedSql.match(/CREATE TABLE\s+"?[a-z_]+"?/gi) ?? [];
    expect(createTableMatches.length).toBe(32);

    for (const tableName of EXPECTED_TABLES) {
      const rlsRegex = new RegExp(
        `ALTER TABLE\\s+(?:"?public"?\\.)?"?${tableName}"?\\s+ENABLE ROW LEVEL SECURITY`,
        'i'
      );
      expect(combinedSql).toMatch(rlsRegex);
    }

    expect(combinedSql).toMatch(/REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon,\s*authenticated/i);
    expect(combinedSql).toMatch(/INSERT INTO\s+(?:"?public"?\.)?"?plan_tier_configs"?/i);
    expect(combinedSql).toMatch(/'free'/);
    expect(combinedSql).toMatch(/'pro'/);
    expect(combinedSql).toMatch(/'enterprise'/);
    expect(combinedSql).not.toMatch(/CREATE\s+(?:OR REPLACE\s+)?TRIGGER/i);
  });
});
