import { SQL, sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { users } from './identity';
import { sharedSpaces } from './spaces';

export interface SnapshotCategoryItem {
  categoryId: string;
  categoryName: string;
  totalExpense: number;
}

export const monthlySummarySnapshots = pgTable(
  'monthly_summary_snapshots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    yearMonth: text('year_month').notNull(),
    totalRegularIncome: bigint('total_regular_income', { mode: 'number' }).notNull().default(0),
    totalRegularExpense: bigint('total_regular_expense', { mode: 'number' }).notNull().default(0),
    netRegularCashflow: bigint('net_regular_cashflow', { mode: 'number' }).generatedAlwaysAs(
      (): SQL => sql`total_regular_income - total_regular_expense`
    ),
    totalAssetPurchases: bigint('total_asset_purchases', { mode: 'number' }).notNull().default(0),
    totalAssetSales: bigint('total_asset_sales', { mode: 'number' }).notNull().default(0),
    totalBorrowed: bigint('total_borrowed', { mode: 'number' }).notNull().default(0),
    totalDebtRepaid: bigint('total_debt_repaid', { mode: 'number' }).notNull().default(0),
    totalLent: bigint('total_lent', { mode: 'number' }).notNull().default(0),
    totalLoanCollected: bigint('total_loan_collected', { mode: 'number' }).notNull().default(0),
    danaSisaOpening: bigint('dana_sisa_opening', { mode: 'number' }).notNull().default(0),
    danaSisaInflows: bigint('dana_sisa_inflows', { mode: 'number' }).notNull().default(0),
    danaSisaSpent: bigint('dana_sisa_spent', { mode: 'number' }).notNull().default(0),
    danaSisaRolloverIn: bigint('dana_sisa_rollover_in', { mode: 'number' }).notNull().default(0),
    danaSisaClosing: bigint('dana_sisa_closing', { mode: 'number' }).notNull().default(0),
    danaSisaUsagePct: numeric('dana_sisa_usage_pct', { precision: 5, scale: 2 }).notNull().default('0.00'),
    categoryBreakdown: jsonb('category_breakdown').$type<SnapshotCategoryItem[]>().notNull().default([]),
    sealedAt: timestamp('sealed_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique('uq_monthly_summary_snapshots_space_month').on(table.spaceId, table.yearMonth),
    check('chk_mss_year_month_fmt', sql`${table.yearMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check('chk_mss_reg_income', sql`${table.totalRegularIncome} >= 0`),
    check('chk_mss_reg_expense', sql`${table.totalRegularExpense} >= 0`),
    check('chk_mss_asset_buy', sql`${table.totalAssetPurchases} >= 0`),
    check('chk_mss_asset_sell', sql`${table.totalAssetSales} >= 0`),
    check('chk_mss_borrowed', sql`${table.totalBorrowed} >= 0`),
    check('chk_mss_debt_repaid', sql`${table.totalDebtRepaid} >= 0`),
    check('chk_mss_lent', sql`${table.totalLent} >= 0`),
    check('chk_mss_loan_collected', sql`${table.totalLoanCollected} >= 0`),
    check('chk_mss_ds_open', sql`${table.danaSisaOpening} >= 0`),
    check('chk_mss_ds_in', sql`${table.danaSisaInflows} >= 0`),
    check('chk_mss_ds_spent', sql`${table.danaSisaSpent} >= 0`),
    check('chk_mss_ds_roll', sql`${table.danaSisaRolloverIn} >= 0`),
    check('chk_mss_ds_close', sql`${table.danaSisaClosing} >= 0`),
    check('chk_mss_ds_pct', sql`${table.danaSisaUsagePct} >= 0`)
  ]
);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id').references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    priority: text('priority').notNull().default('medium'),
    title: text('title').notNull(),
    message: text('message').notNull(),
    relatedEntityType: text('related_entity_type'),
    relatedEntityId: uuid('related_entity_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_notifications_space_created').on(table.spaceId, table.createdAt.desc()),
    check('chk_notifications_priority', sql`${table.priority} IN ('low', 'medium', 'high', 'urgent')`)
  ]
);

export const notificationRecipients = pgTable(
  'notification_recipients',
  {
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    fcmDispatchedAt: timestamp('fcm_dispatched_at', { withTimezone: true })
  },
  (table) => [
    primaryKey({ columns: [table.notificationId, table.userId] }),
    index('idx_notif_recipients_user_all').on(table.userId, table.notificationId.desc()),
    index('idx_notif_recipients_user_unread')
      .on(table.userId, table.notificationId.desc())
      .where(sql`${table.isRead} = false`)
  ]
);

export const aiIngestionLogs = pgTable(
  'ai_ingestion_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    sourceChannel: text('source_channel').notNull(),
    mode: text('mode').notNull(),
    idempotencyKey: text('idempotency_key'),
    status: text('status').notNull(),
    detectedOperation: text('detected_operation'),
    resultEntityType: text('result_entity_type'),
    resultEntityId: uuid('result_entity_id'),
    modelName: text('model_name').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_ai_ingestion_commit_idempotency')
      .on(table.spaceId, table.idempotencyKey)
      .where(sql`${table.mode} = 'commit' AND ${table.idempotencyKey} IS NOT NULL AND ${table.status} = 'committed'`),
    index('idx_ai_logs_user_recent').on(table.userId, table.createdAt.desc()),
    index('idx_ai_logs_space_recent').on(table.spaceId, table.createdAt.desc()),
    check('chk_ai_logs_channel', sql`${table.sourceChannel} IN ('telegram', 'web', 'android', 'ios', 'external')`),
    check('chk_ai_logs_mode', sql`${table.mode} IN ('preview', 'commit')`),
    check(
      'chk_ai_logs_idem_len',
      sql`${table.idempotencyKey} IS NULL OR length(trim(${table.idempotencyKey})) BETWEEN 8 AND 128`
    ),
    check(
      'chk_ai_logs_status',
      sql`${table.status} IN ('previewed', 'committed', 'ambiguous', 'unsupported', 'rejected', 'provider_error')`
    ),
    check(
      'chk_ai_logs_operation',
      sql`${table.detectedOperation} IS NULL OR ${table.detectedOperation} IN ('expense', 'borrow', 'debt_repayment', 'lend', 'loan_repayment')`
    ),
    check(
      'chk_ai_logs_result_entity',
      sql`${table.resultEntityType} IS NULL OR ${table.resultEntityType} IN ('transaction', 'debt_loan_event')`
    ),
    check('chk_ai_logs_latency_non_neg', sql`${table.latencyMs} >= 0`)
  ]
);

export const spaceJobIdempotency = pgTable(
  'space_job_idempotency',
  {
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    jobType: text('job_type').notNull(),
    periodKey: text('period_key').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    primaryKey({ columns: [table.spaceId, table.jobType, table.periodKey] }),
    check(
      'chk_space_job_type',
      sql`${table.jobType} IN ('month_end_reset', 'daily_rule_income', 'daily_due_debt_reminder')`
    )
  ]
);

export const jobExecutionLogs = pgTable(
  'job_execution_logs',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    jobName: text('job_name').notNull(),
    targetWibDate: date('target_wib_date', { mode: 'string' }).notNull(),
    status: text('status').notNull(),
    spacesProcessed: integer('spaces_processed').notNull().default(0),
    spacesSucceeded: integer('spaces_succeeded').notNull().default(0),
    spacesFailed: integer('spaces_failed').notNull().default(0),
    errorSummary: text('error_summary'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true })
  },
  (table) => [
    index('idx_job_exec_logs_lookup').on(table.jobName, table.targetWibDate.desc()),
    check('chk_job_exec_name', sql`${table.jobName} IN ('month-end-reset', 'daily-wib')`),
    check('chk_job_exec_status', sql`${table.status} IN ('running', 'succeeded', 'partial_failed', 'failed')`),
    check('chk_job_exec_processed', sql`${table.spacesProcessed} >= 0`),
    check('chk_job_exec_succeeded', sql`${table.spacesSucceeded} >= 0`),
    check('chk_job_exec_failed', sql`${table.spacesFailed} >= 0`)
  ]
);
