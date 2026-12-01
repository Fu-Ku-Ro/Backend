import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { users } from './identity';

export const sharedSpaces = pgTable(
  'shared_spaces',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_shared_spaces_owner_user_id').on(table.ownerUserId),
    check('chk_shared_spaces_name_len', sql`length(trim(${table.name})) BETWEEN 1 AND 120`)
  ]
);

export const spaceMemberships = pgTable(
  'space_memberships',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    role: text('role').notNull(),
    status: text('status').notNull().default('active'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull().defaultNow(),
    suspendedAt: timestamp('suspended_at', { withTimezone: true }),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    uniqueIndex('uq_space_memberships_one_active_space_per_user')
      .on(table.userId)
      .where(sql`${table.status} IN ('active', 'suspended')`),
    uniqueIndex('uq_space_memberships_one_owner_per_space')
      .on(table.spaceId)
      .where(sql`${table.role} = 'owner' AND ${table.status} = 'active'`),
    uniqueIndex('uq_space_memberships_active_pair')
      .on(table.spaceId, table.userId)
      .where(sql`${table.status} IN ('active', 'suspended')`),
    index('idx_space_memberships_live_lookup')
      .on(table.userId, table.spaceId)
      .where(sql`${table.status} IN ('active', 'suspended')`),
    index('idx_space_memberships_space_joined').on(table.spaceId, table.status, table.joinedAt.asc()),
    check('chk_space_memberships_role', sql`${table.role} IN ('owner', 'member')`),
    check('chk_space_memberships_status', sql`${table.status} IN ('active', 'suspended', 'removed')`),
    check('chk_space_memberships_owner_active', sql`${table.role} != 'owner' OR ${table.status} = 'active'`),
    check('chk_space_memberships_removed_at', sql`${table.status} != 'removed' OR ${table.removedAt} IS NOT NULL`)
  ]
);

export const inviteCodes = pgTable(
  'invite_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spaceId: uuid('space_id')
      .notNull()
      .references(() => sharedSpaces.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull().unique(),
    codePrefix: text('code_prefix').notNull(),
    status: text('status').notNull().default('active'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_invite_codes_space_active').on(table.spaceId, table.status, table.expiresAt.desc()),
    index('idx_invite_codes_created_by').on(table.createdBy),
    index('idx_invite_codes_used_by')
      .on(table.usedBy)
      .where(sql`${table.usedBy} IS NOT NULL`),
    check('chk_invite_codes_prefix_len', sql`length(${table.codePrefix}) BETWEEN 4 AND 12`),
    check('chk_invite_codes_status', sql`${table.status} IN ('active', 'used', 'expired', 'revoked')`)
  ]
);

export const inviteCodeAttempts = pgTable(
  'invite_code_attempts',
  {
    id: bigint('id', { mode: 'number' }).generatedAlwaysAsIdentity().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    succeeded: boolean('succeeded').notNull().default(false),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [
    index('idx_invite_attempts_recent_failures')
      .on(table.userId, table.attemptedAt.desc())
      .where(sql`${table.succeeded} = false`)
  ]
);
