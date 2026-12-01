import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { categories } from './budgeting';
import { users } from './identity';
import { sharedSpaces } from './spaces';
import { wallets } from './wallets';

export const recurringSchedules = pgTable(
  'recurring_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    type: text('type').notNull(),
    frequency: text('frequency').notNull(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    dayOfWeek: smallint('day_of_week'),
    dayOfMonth: smallint('day_of_month'),
    monthOfYear: smallint('month_of_year'),
    startDate: date('start_date', { mode: 'string' }).notNull(),
    endDate: date('end_date', { mode: 'string' }),
    nextRunDate: date('next_run_date', { mode: 'string' }).notNull(),
    lastRunDate: date('last_run_date', { mode: 'string' }),
    status: text('status').notNull().default('active'),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_recurring_due_active')
      .on(table.nextRunDate)
      .where(sql`${table.status} = 'active'`),
    index('idx_recurring_space_status').on(table.spaceId, table.status),
    index('idx_recurring_wallet').on(table.walletId),
    index('idx_recurring_category').on(table.categoryId),
    index('idx_recurring_created_by').on(table.createdBy),
    check('chk_recurring_purpose', sql`${table.purpose} IN ('rule_income', 'fixed_expense')`),
    check('chk_recurring_type', sql`${table.type} IN ('income', 'expense')`),
    check('chk_recurring_frequency', sql`${table.frequency} IN ('daily', 'weekly', 'monthly', 'yearly')`),
    check('chk_recurring_amount_pos', sql`${table.amount} > 0`),
    check('chk_recurring_dow', sql`${table.dayOfWeek} IS NULL OR ${table.dayOfWeek} BETWEEN 0 AND 6`),
    check('chk_recurring_dom', sql`${table.dayOfMonth} IS NULL OR ${table.dayOfMonth} BETWEEN 1 AND 31`),
    check('chk_recurring_moy', sql`${table.monthOfYear} IS NULL OR ${table.monthOfYear} BETWEEN 1 AND 12`),
    check('chk_recurring_status', sql`${table.status} IN ('active', 'paused', 'deleted')`),
    check(
      'chk_recurring_purpose_rules',
      sql`(${table.purpose} = 'rule_income' AND ${table.type} = 'income' AND ${table.frequency} = 'monthly' AND ${table.dayOfMonth} = 1) OR (${table.purpose} = 'fixed_expense' AND ${table.type} = 'expense')`
    ),
    check('chk_recurring_dates', sql`${table.endDate} IS NULL OR ${table.endDate} >= ${table.startDate}`)
  ]
);

export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    occurredDate: date('occurred_date', { mode: 'string' }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    yearMonth: text('year_month').notNull(),
    note: text('note'),
    source: text('source').notNull().default('manual'),
    ocrSubmissionKey: text('ocr_submission_key'),
    recurringScheduleId: uuid('recurring_schedule_id').references(() => recurringSchedules.id, {
      onDelete: 'set null'
    }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    isDeleted: boolean('is_deleted').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_transactions_space_ocr_key')
      .on(table.spaceId, table.ocrSubmissionKey)
      .where(sql`${table.ocrSubmissionKey} IS NOT NULL`),
    index('idx_tx_space_feed')
      .on(table.spaceId, table.occurredDate.desc(), table.createdAt.desc())
      .where(sql`${table.isDeleted} = false`),
    index('idx_tx_open_month_summary')
      .on(table.spaceId, table.yearMonth, table.type, table.categoryId)
      .where(sql`${table.isDeleted} = false`),
    index('idx_tx_wallet').on(table.walletId),
    index('idx_tx_category').on(table.categoryId),
    index('idx_tx_recurring_schedule')
      .on(table.recurringScheduleId)
      .where(sql`${table.recurringScheduleId} IS NOT NULL`),
    index('idx_tx_created_by').on(table.createdBy),
    index('idx_tx_updated_by')
      .on(table.updatedBy)
      .where(sql`${table.updatedBy} IS NOT NULL`),
    index('idx_tx_deleted_by')
      .on(table.deletedBy)
      .where(sql`${table.deletedBy} IS NOT NULL`),
    check('chk_tx_type', sql`${table.type} IN ('income', 'expense')`),
    check('chk_tx_amount_pos', sql`${table.amount} > 0`),
    check('chk_tx_year_month_fmt', sql`${table.yearMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check('chk_tx_source', sql`${table.source} IN ('manual', 'ocr', 'recurring', 'ai_chat')`),
    check(
      'chk_tx_ocr_key_len',
      sql`${table.ocrSubmissionKey} IS NULL OR length(trim(${table.ocrSubmissionKey})) BETWEEN 8 AND 128`
    )
  ]
);

export const transactionBudgetAllocations = pgTable(
  'transaction_budget_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    transactionId: uuid('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    allocationKind: text('allocation_kind').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_tx_alloc_space_cat').on(table.spaceId, table.categoryId, table.createdAt.desc()),
    index('idx_tx_alloc_tx').on(table.transactionId),
    index('idx_tx_alloc_cat').on(table.categoryId),
    check('chk_tx_alloc_kind', sql`${table.allocationKind} IN ('manual', 'rule', 'rounding_remainder')`),
    check('chk_tx_alloc_amount_pos', sql`${table.amount} > 0`)
  ]
);

export const recurringExecutionLogs = pgTable(
  'recurring_execution_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    scheduleId: uuid('schedule_id')
      .notNull()
      .references(() => recurringSchedules.id, { onDelete: 'cascade' }),
    scheduledDate: date('scheduled_date', { mode: 'string' }).notNull(),
    status: text('status').notNull(),
    transactionId: uuid('transaction_id').references(() => transactions.id, { onDelete: 'set null' }),
    failureReason: text('failure_reason'),
    executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
    retriedAt: timestamp('retried_at', { withTimezone: true }),
    retriedBy: uuid('retried_by').references(() => users.id, { onDelete: 'set null' })
  },
  (table) => [
    unique('uq_recurring_execution_logs_run').on(table.scheduleId, table.scheduledDate),
    index('idx_recurring_logs_space_date').on(table.spaceId, table.scheduledDate.desc()),
    index('idx_recurring_logs_tx')
      .on(table.transactionId)
      .where(sql`${table.transactionId} IS NOT NULL`),
    index('idx_recurring_logs_retried_by')
      .on(table.retriedBy)
      .where(sql`${table.retriedBy} IS NOT NULL`),
    check('chk_recurring_exec_status', sql`${table.status} IN ('succeeded', 'failed', 'manually_retried')`)
  ]
);
