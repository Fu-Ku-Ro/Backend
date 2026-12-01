import { sql } from 'drizzle-orm';
import { bigint, check, date, index, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { categories } from './budgeting';
import { users } from './identity';
import { sharedSpaces } from './spaces';
import { wallets } from './wallets';

export const assetHoldings = pgTable(
  'asset_holdings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    rdnWalletId: uuid('rdn_wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    assetType: text('asset_type').notNull(),
    symbol: text('symbol').notNull(),
    name: text('name').notNull(),
    quantity: numeric('quantity', { precision: 24, scale: 8 }).notNull().default('0'),
    totalCostBasis: bigint('total_cost_basis', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_asset_holdings_per_rdn_asset').on(table.rdnWalletId, table.assetType, sql`upper(${table.symbol})`),
    index('idx_asset_holdings_space').on(table.spaceId),
    check('chk_asset_holdings_type', sql`${table.assetType} IN ('stock', 'crypto', 'gold', 'sbn', 'rdpu', 'bond')`),
    check('chk_asset_holdings_symbol_len', sql`length(trim(${table.symbol})) BETWEEN 1 AND 50`),
    check('chk_asset_holdings_name_len', sql`length(trim(${table.name})) BETWEEN 1 AND 120`),
    check('chk_asset_holdings_qty_non_neg', sql`${table.quantity} >= 0`),
    check('chk_asset_holdings_basis_non_neg', sql`${table.totalCostBasis} >= 0`),
    check('chk_asset_holdings_zero_qty_zero_basis', sql`${table.quantity} > 0 OR ${table.totalCostBasis} = 0`)
  ]
);

export const assetTrades = pgTable(
  'asset_trades',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    holdingId: uuid('holding_id')
      .notNull()
      .references(() => assetHoldings.id, { onDelete: 'restrict' }),
    rdnWalletId: uuid('rdn_wallet_id')
      .notNull()
      .references(() => wallets.id, { onDelete: 'restrict' }),
    side: text('side').notNull(),
    expenseCategoryId: uuid('expense_category_id').references(() => categories.id, {
      onDelete: 'restrict'
    }),
    quantityDelta: numeric('quantity_delta', { precision: 24, scale: 8 }).notNull(),
    totalAmount: bigint('total_amount', { mode: 'number' }).notNull(),
    costBasisRemoved: bigint('cost_basis_removed', { mode: 'number' }),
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
    index('idx_asset_trades_space_month').on(table.spaceId, table.yearMonth, table.side),
    index('idx_asset_trades_holding').on(table.holdingId, table.occurredDate.desc()),
    index('idx_asset_trades_rdn_wallet').on(table.rdnWalletId),
    index('idx_asset_trades_expense_cat')
      .on(table.expenseCategoryId)
      .where(sql`${table.expenseCategoryId} IS NOT NULL`),
    index('idx_asset_trades_created_by').on(table.createdBy),
    check('chk_asset_trades_side', sql`${table.side} IN ('buy', 'sell')`),
    check('chk_asset_trades_qty_pos', sql`${table.quantityDelta} > 0`),
    check('chk_asset_trades_amount_non_neg', sql`${table.totalAmount} >= 0`),
    check('chk_asset_trades_basis_non_neg', sql`${table.costBasisRemoved} IS NULL OR ${table.costBasisRemoved} >= 0`),
    check('chk_asset_trades_year_month_fmt', sql`${table.yearMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check(
      'chk_asset_trades_side_rules',
      sql`(${table.side} = 'buy' AND ${table.expenseCategoryId} IS NOT NULL AND ${table.totalAmount} > 0 AND ${table.costBasisRemoved} IS NULL) OR (${table.side} = 'sell' AND ${table.expenseCategoryId} IS NULL AND ${table.costBasisRemoved} IS NOT NULL)`
    )
  ]
);
