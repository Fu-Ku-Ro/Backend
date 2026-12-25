import { sql } from 'drizzle-orm';
import { bigint, check, date, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { categories } from './budgeting';
import { users } from './identity';
import { sharedSpaces } from './spaces';
import { wallets } from './wallets';

export const debtLoanParties = pgTable(
  'debt_loan_parties',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    contact: text('contact'),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_debt_loan_parties_name_per_space').on(table.spaceId, sql`lower(${table.name})`),
    index('idx_debt_parties_created_by').on(table.createdBy),
    check('chk_debt_parties_name_len', sql`length(trim(${table.name})) BETWEEN 1 AND 120`)
  ]
);

export const debtLoanContracts = pgTable(
  'debt_loan_contracts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    partyId: uuid('party_id')
      .notNull()
      .references(() => debtLoanParties.id, { onDelete: 'restrict' }),
    direction: text('direction').notNull(),
    principalAmount: bigint('principal_amount', { mode: 'number' }).notNull(),
    remainingBalance: bigint('remaining_balance', { mode: 'number' }).notNull(),
    dueDate: date('due_date', { mode: 'string' }),
    status: text('status').notNull().default('active'),
    note: text('note'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_debt_contracts_fifo_active')
      .on(table.spaceId, table.partyId, table.direction, table.createdAt.asc(), table.id.asc())
      .where(sql`${table.status} = 'active'`),
    index('idx_debt_contracts_due_reminders')
      .on(table.spaceId, table.dueDate)
      .where(sql`${table.status} = 'active' AND ${table.dueDate} IS NOT NULL`),
    index('idx_debt_contracts_party').on(table.partyId),
    index('idx_debt_contracts_created_by').on(table.createdBy),
    check('chk_debt_contract_direction', sql`${table.direction} IN ('debt', 'loan')`),
    check('chk_debt_contract_principal_pos', sql`${table.principalAmount} > 0`),
    check(
      'chk_debt_contract_remaining_bounds',
      sql`${table.remainingBalance} >= 0 AND ${table.remainingBalance} <= ${table.principalAmount}`
    ),
    check('chk_debt_contract_status', sql`${table.status} IN ('active', 'completed')`),
    check(
      'chk_debt_contract_state_consistency',
      sql`(${table.status} = 'active' AND ${table.remainingBalance} > 0 AND ${table.completedAt} IS NULL) OR (${table.status} = 'completed' AND ${table.remainingBalance} = 0)`
    )
  ]
);

export const debtLoanEvents = pgTable(
  'debt_loan_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    partyId: uuid('party_id')
      .notNull()
      .references(() => debtLoanParties.id, { onDelete: 'restrict' }),
    kind: text('kind').notNull(),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    expenseCategoryId: uuid('expense_category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    occurredDate: date('occurred_date', { mode: 'string' }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    yearMonth: text('year_month').notNull(),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_debt_events_space_month').on(table.spaceId, table.yearMonth, table.kind),
    index('idx_debt_events_party').on(table.partyId, table.occurredDate.desc()),
    index('idx_debt_events_wallet').on(table.walletId),
    index('idx_debt_events_category').on(table.expenseCategoryId),
    index('idx_debt_events_created_by').on(table.createdBy),
    check('chk_debt_event_kind', sql`${table.kind} IN ('borrow', 'debt_repayment', 'lend', 'loan_repayment')`),
    check('chk_debt_event_amount_pos', sql`${table.amount} > 0`),
    check('chk_debt_event_year_month_fmt', sql`${table.yearMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`)
  ]
);

export const debtLoanEventAllocations = pgTable(
  'debt_loan_event_allocations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    eventId: uuid('event_id')
      .notNull()
      .references(() => debtLoanEvents.id, { onDelete: 'cascade' }),
    contractId: uuid('contract_id')
      .notNull()
      .references(() => debtLoanContracts.id, { onDelete: 'restrict' }),
    appliedAmount: bigint('applied_amount', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique('uq_debt_loan_event_allocations_pair').on(table.eventId, table.contractId),
    index('idx_debt_alloc_space').on(table.spaceId),
    index('idx_debt_alloc_contract').on(table.contractId),
    check('chk_debt_alloc_amount_pos', sql`${table.appliedAmount} > 0`)
  ]
);
