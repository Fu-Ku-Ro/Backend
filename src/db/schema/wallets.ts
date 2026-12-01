import { SQL, sql } from 'drizzle-orm';
import { bigint, boolean, check, date, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './identity';
import { sharedSpaces } from './spaces';

export const wallets = pgTable(
  'wallets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0),
    status: text('status').notNull().default('active'),
    description: text('description'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_wallets_active_name_per_space')
      .on(table.spaceId, sql`lower(${table.name})`)
      .where(sql`${table.status} != 'archived'`),
    index('idx_wallets_space_created').on(table.spaceId, table.isDefault.desc(), table.createdAt.asc()),
    check('chk_wallets_name_len', sql`length(trim(${table.name})) BETWEEN 1 AND 100`),
    check('chk_wallets_type', sql`${table.type} IN ('cash', 'bank', 'ewallet', 'rdn')`),
    check('chk_wallets_balance_non_neg', sql`${table.balance} >= 0`),
    check('chk_wallets_status', sql`${table.status} IN ('active', 'blocked', 'archived')`),
    check('chk_wallets_default_active', sql`NOT ${table.isDefault} OR ${table.status} = 'active'`),
    check('chk_wallets_archived_zero', sql`${table.status} != 'archived' OR ${table.balance} = 0`)
  ]
);

export const walletTransfers = pgTable(
  'wallet_transfers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    sourceWalletId: uuid('source_wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    destWalletId: uuid('dest_wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    occurredDate: date('occurred_date', { mode: 'string' }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    rdnConfirmed: boolean('rdn_confirmed').notNull().default(false),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_wallet_transfers_space_date').on(table.spaceId, table.occurredDate.desc(), table.createdAt.desc()),
    index('idx_wallet_transfers_source_wallet').on(table.sourceWalletId),
    index('idx_wallet_transfers_dest_wallet').on(table.destWalletId),
    index('idx_wallet_transfers_created_by').on(table.createdBy),
    check('chk_wallet_transfers_amount_pos', sql`${table.amount} > 0`),
    check('chk_wallet_transfers_distinct_wallets', sql`${table.sourceWalletId} <> ${table.destWalletId}`)
  ]
);

export const walletBalanceAdjustments = pgTable(
  'wallet_balance_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    walletId: uuid('wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    previousBalance: bigint('previous_balance', { mode: 'number' }).notNull(),
    targetBalance: bigint('target_balance', { mode: 'number' }).notNull(),
    deltaAmount: bigint('delta_amount', { mode: 'number' }).generatedAlwaysAs(
      (): SQL => sql`target_balance - previous_balance`
    ),
    occurredDate: date('occurred_date', { mode: 'string' }).notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    note: text('note'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_wallet_adjustments_wallet_date').on(table.walletId, table.occurredDate.desc(), table.createdAt.desc()),
    index('idx_wallet_adjustments_space_date').on(table.spaceId, table.occurredDate.desc()),
    index('idx_wallet_adjustments_created_by').on(table.createdBy),
    check('chk_wallet_adj_prev_non_neg', sql`${table.previousBalance} >= 0`),
    check('chk_wallet_adj_target_non_neg', sql`${table.targetBalance} >= 0`)
  ]
);
