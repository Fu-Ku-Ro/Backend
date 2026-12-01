import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { users } from './identity';
import { sharedSpaces, spaceMemberships } from './spaces';

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    parentCategoryId: uuid('parent_category_id'),
    name: text('name').notNull(),
    type: text('type').notNull(),
    icon: text('icon').notNull().default('tag'),
    color: text('color').notNull().default('#64748B'),
    isSystem: boolean('is_system').notNull().default(false),
    status: text('status').notNull().default('active'),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    foreignKey({
      columns: [table.parentCategoryId],
      foreignColumns: [table.id],
      name: 'categories_parent_category_id_fkey'
    }).onDelete('restrict'),
    uniqueIndex('uq_categories_one_dana_sisa_per_space')
      .on(table.spaceId)
      .where(sql`${table.isSystem} = true`),
    uniqueIndex('uq_categories_active_name')
      .on(
        table.spaceId,
        sql`coalesce(${table.parentCategoryId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        table.type,
        sql`lower(${table.name})`
      )
      .where(sql`${table.status} = 'active'`),
    index('idx_categories_space_type').on(table.spaceId, table.type, table.status),
    index('idx_categories_parent')
      .on(table.parentCategoryId)
      .where(sql`${table.parentCategoryId} IS NOT NULL`),
    check('chk_categories_name_len', sql`length(trim(${table.name})) BETWEEN 1 AND 100`),
    check('chk_categories_type', sql`${table.type} IN ('income', 'expense')`),
    check('chk_categories_status', sql`${table.status} IN ('active', 'archived')`),
    check('chk_categories_no_self_parent', sql`${table.parentCategoryId} IS DISTINCT FROM ${table.id}`),
    check(
      'chk_categories_system_dana_sisa',
      sql`NOT ${table.isSystem} OR (${table.type} = 'expense' AND ${table.parentCategoryId} IS NULL AND ${table.status} = 'active')`
    )
  ]
);

export const memberCategoryPermissions = pgTable(
  'member_category_permissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    membershipId: uuid('membership_id')
      .notNull()
      .references(() => spaceMemberships.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    grantedBy: uuid('granted_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique('uq_member_category_permissions_pair').on(table.membershipId, table.categoryId),
    index('idx_member_cat_perms_space').on(table.spaceId),
    index('idx_member_cat_perms_category').on(table.categoryId),
    index('idx_member_cat_perms_granted_by').on(table.grantedBy)
  ]
);

export const budgetingRules = pgTable(
  'budgeting_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    incomeCategoryId: uuid('income_category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    status: text('status').notNull(),
    effectiveMonth: text('effective_month').notNull(),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    retiredAt: timestamp('retired_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_budgeting_rules_one_active_per_space')
      .on(table.spaceId)
      .where(sql`${table.status} = 'active'`),
    uniqueIndex('uq_budgeting_rules_one_scheduled_per_space')
      .on(table.spaceId)
      .where(sql`${table.status} = 'scheduled'`),
    index('idx_budgeting_rules_space_status').on(table.spaceId, table.status, table.createdAt.desc()),
    index('idx_budgeting_rules_income_cat').on(table.incomeCategoryId),
    index('idx_budgeting_rules_created_by').on(table.createdBy),
    check('chk_budgeting_rules_status', sql`${table.status} IN ('scheduled', 'active', 'historical', 'canceled')`),
    check('chk_budgeting_rules_month_fmt', sql`${table.effectiveMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`)
  ]
);

export const budgetingRuleLines = pgTable(
  'budgeting_rule_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ruleId: uuid('rule_id')
      .notNull()
      .references(() => budgetingRules.id, { onDelete: 'cascade' }),
    expenseCategoryId: uuid('expense_category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    percentage: smallint('percentage').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique('uq_budgeting_rule_lines_pair').on(table.ruleId, table.expenseCategoryId),
    index('idx_budgeting_rule_lines_cat').on(table.expenseCategoryId),
    check('chk_budgeting_rule_lines_pct', sql`${table.percentage} BETWEEN 1 AND 100`)
  ]
);

export const monthlyCategoryBudgets = pgTable(
  'monthly_category_budgets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    yearMonth: text('year_month').notNull(),
    openingBalance: bigint('opening_balance', { mode: 'number' }).notNull().default(0),
    allocatedAmount: bigint('allocated_amount', { mode: 'number' }).notNull().default(0),
    rolloverInAmount: bigint('rollover_in_amount', { mode: 'number' }).notNull().default(0),
    spentAmount: bigint('spent_amount', { mode: 'number' }).notNull().default(0),
    remainingBalance: bigint('remaining_balance', { mode: 'number' }).notNull().default(0),
    warningNotified: boolean('warning_notified').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    unique('uq_monthly_category_budgets_key').on(table.spaceId, table.yearMonth, table.categoryId),
    index('idx_monthly_budgets_category').on(table.categoryId),
    index('idx_monthly_budgets_space_month').on(table.spaceId, table.yearMonth),
    check('chk_mcb_year_month_fmt', sql`${table.yearMonth} ~ '^\\d{4}-(0[1-9]|1[0-2])$'`),
    check('chk_mcb_opening_non_neg', sql`${table.openingBalance} >= 0`),
    check('chk_mcb_allocated_non_neg', sql`${table.allocatedAmount} >= 0`),
    check('chk_mcb_rollover_non_neg', sql`${table.rolloverInAmount} >= 0`),
    check('chk_mcb_spent_non_neg', sql`${table.spentAmount} >= 0`),
    check('chk_mcb_remaining_non_neg', sql`${table.remainingBalance} >= 0`)
  ]
);
