import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const planTierConfigs = pgTable(
  'plan_tier_configs',
  {
    tierName: text('tier_name').primaryKey(),
    additionalWalletLimit: integer('additional_wallet_limit'),
    maxMembers: integer('max_members').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    check('chk_plan_tier_name', sql`${table.tierName} IN ('free', 'pro', 'enterprise')`),
    check(
      'chk_plan_tier_wallet_limit',
      sql`${table.additionalWalletLimit} IS NULL OR ${table.additionalWalletLimit} >= 0`
    ),
    check('chk_plan_tier_max_members', sql`${table.maxMembers} > 0`)
  ]
);

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    email: text('email').notNull().unique(),
    displayName: text('display_name'),
    photoUrl: text('photo_url'),
    planTier: text('plan_tier')
      .notNull()
      .default('free')
      .references(() => planTierConfigs.tierName, { onDelete: 'restrict' }),
    notificationPreferences: jsonb('notification_preferences')
      .$type<{ budgetWarnings: boolean; debtReminders: boolean; push: boolean }>()
      .notNull()
      .default({ budgetWarnings: true, debtReminders: true, push: true }),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_users_plan_tier').on(table.planTier),
    check('chk_users_email_len', sql`length(trim(${table.email})) BETWEEN 3 AND 320`),
    check('chk_users_display_name_len', sql`${table.displayName} IS NULL OR length(trim(${table.displayName})) <= 120`)
  ]
);

export const fcmTokens = pgTable(
  'fcm_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    deviceType: text('device_type').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_fcm_tokens_user_id').on(table.userId),
    check('chk_fcm_token_len', sql`length(trim(${table.token})) BETWEEN 10 AND 512`),
    check('chk_fcm_device_type', sql`${table.deviceType} IN ('android', 'ios', 'web')`)
  ]
);

export const userApiKeys = pgTable(
  'user_api_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull().unique(),
    keyPrefix: text('key_prefix').notNull(),
    scopes: text('scopes')
      .array()
      .notNull()
      .default(sql`ARRAY['ai:ingest']::text[]`),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_user_api_keys_user_active')
      .on(table.userId, table.createdAt.desc())
      .where(sql`${table.revokedAt} IS NULL`),
    check('chk_user_api_keys_name_len', sql`length(trim(${table.name})) BETWEEN 1 AND 80`),
    check('chk_user_api_keys_prefix_len', sql`length(${table.keyPrefix}) BETWEEN 6 AND 16`)
  ]
);
