import { and, asc, count, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { PlanTier } from '../../config/tiers';
import {
  categories,
  DbExecutor,
  inviteCodeAttempts,
  inviteCodes,
  memberCategoryPermissions,
  planTierConfigs,
  sharedSpaces,
  spaceMemberships,
  users,
  wallets
} from '../../db';
import { SpaceContext } from '../../shared/types/express';

export async function loadLiveSpaceContextFromDb(db: DbExecutor, userId: string): Promise<SpaceContext | null> {
  const ownerUser = alias(users, 'owner_user');
  const memberUser = alias(users, 'member_user');

  const [row] = await db
    .select({
      spaceId: sharedSpaces.id,
      role: spaceMemberships.role,
      status: spaceMemberships.status,
      ownerTier: ownerUser.planTier,
      memberIsActive: memberUser.isActive
    })
    .from(spaceMemberships)
    .innerJoin(sharedSpaces, eq(sharedSpaces.id, spaceMemberships.spaceId))
    .innerJoin(ownerUser, eq(ownerUser.id, sharedSpaces.ownerUserId))
    .innerJoin(memberUser, eq(memberUser.id, spaceMemberships.userId))
    .where(and(eq(spaceMemberships.userId, userId), inArray(spaceMemberships.status, ['active', 'suspended'])))
    .limit(1);

  if (!row || !row.memberIsActive) {
    return null;
  }

  return {
    spaceId: row.spaceId,
    role: row.role as 'owner' | 'member',
    status: row.status as 'active' | 'suspended',
    ownerTier: row.ownerTier as PlanTier
  };
}

export class SpacesRepository {
  async ensureUserExists(
    db: DbExecutor,
    id: string,
    email: string,
    defaults?: { displayName?: string | null; photoUrl?: string | null }
  ): Promise<void> {
    await db
      .insert(users)
      .values({
        id,
        email,
        displayName: defaults?.displayName ?? null,
        photoUrl: defaults?.photoUrl ?? null,
        planTier: 'free'
      })
      .onConflictDoNothing({ target: users.id });
  }

  async lockUserRow(tx: DbExecutor, userId: string): Promise<{ planTier: PlanTier }> {
    const rows = await tx.execute<{ plan_tier: string }>(
      sql`SELECT plan_tier FROM users WHERE id = ${userId} FOR UPDATE`
    );
    return { planTier: (rows[0]?.plan_tier as PlanTier | undefined) ?? 'free' };
  }

  async lockSpaceRow(tx: DbExecutor, spaceId: string) {
    const rows = await tx.execute<{ id: string; owner_user_id: string; name: string }>(
      sql`SELECT id, owner_user_id, name FROM shared_spaces WHERE id = ${spaceId} FOR UPDATE`
    );
    return rows[0] ?? null;
  }

  async findTierConfig(db: DbExecutor, tierName: PlanTier) {
    const [row] = await db.select().from(planTierConfigs).where(eq(planTierConfigs.tierName, tierName)).limit(1);
    return row ?? null;
  }

  async createSpaceWithDefaults(tx: DbExecutor, input: { name: string; ownerUserId: string }) {
    const [space] = await tx
      .insert(sharedSpaces)
      .values({ name: input.name, ownerUserId: input.ownerUserId })
      .returning();

    await tx.insert(spaceMemberships).values({
      spaceId: space.id,
      userId: input.ownerUserId,
      role: 'owner',
      status: 'active'
    });

    await tx.insert(wallets).values([
      { spaceId: space.id, name: 'Cash', type: 'cash', isDefault: true, balance: 0, status: 'active' },
      { spaceId: space.id, name: 'Bank', type: 'bank', isDefault: true, balance: 0, status: 'active' },
      { spaceId: space.id, name: 'RDN', type: 'rdn', isDefault: true, balance: 0, status: 'active' }
    ]);

    await tx.insert(categories).values({
      spaceId: space.id,
      name: 'Dana Sisa',
      type: 'expense',
      icon: 'piggy-bank',
      color: '#10B981',
      isSystem: true,
      status: 'active'
    });

    return space;
  }

  async getSpaceOverview(db: DbExecutor, spaceId: string) {
    const [space] = await db
      .select({
        id: sharedSpaces.id,
        name: sharedSpaces.name,
        ownerUserId: sharedSpaces.ownerUserId,
        ownerTier: users.planTier,
        createdAt: sharedSpaces.createdAt
      })
      .from(sharedSpaces)
      .innerJoin(users, eq(users.id, sharedSpaces.ownerUserId))
      .where(eq(sharedSpaces.id, spaceId))
      .limit(1);
    return space ?? null;
  }

  async updateSpaceName(db: DbExecutor, spaceId: string, name: string) {
    const [updated] = await db
      .update(sharedSpaces)
      .set({ name, updatedAt: new Date() })
      .where(eq(sharedSpaces.id, spaceId))
      .returning();
    return updated;
  }

  async listSpaceWalletsForTier(db: DbExecutor, spaceId: string) {
    return db
      .select({
        id: wallets.id,
        isDefault: wallets.isDefault,
        status: wallets.status,
        createdAt: wallets.createdAt
      })
      .from(wallets)
      .where(eq(wallets.spaceId, spaceId))
      .orderBy(asc(wallets.createdAt), asc(wallets.id));
  }

  async listSpaceMembershipsCore(db: DbExecutor, spaceId: string) {
    const members = await db
      .select({
        membershipId: spaceMemberships.id,
        userId: spaceMemberships.userId,
        displayName: users.displayName,
        email: users.email,
        planTier: users.planTier,
        role: spaceMemberships.role,
        status: spaceMemberships.status,
        joinedAt: spaceMemberships.joinedAt
      })
      .from(spaceMemberships)
      .innerJoin(users, eq(users.id, spaceMemberships.userId))
      .where(and(eq(spaceMemberships.spaceId, spaceId), inArray(spaceMemberships.status, ['active', 'suspended'])))
      .orderBy(asc(spaceMemberships.joinedAt), asc(spaceMemberships.id));

    return members.map((m) => ({
      membershipId: m.membershipId,
      userId: m.userId,
      displayName: m.displayName,
      email: m.email,
      planTier: m.planTier as PlanTier,
      role: m.role as 'owner' | 'member',
      status: m.status as 'active' | 'suspended',
      joinedAt: m.joinedAt
    }));
  }

  async listSpaceMembershipsDetailed(db: DbExecutor, spaceId: string) {
    const members = await this.listSpaceMembershipsCore(db, spaceId);

    const perms = await db
      .select({
        membershipId: memberCategoryPermissions.membershipId,
        categoryId: memberCategoryPermissions.categoryId
      })
      .from(memberCategoryPermissions)
      .innerJoin(categories, eq(memberCategoryPermissions.categoryId, categories.id))
      .where(and(eq(memberCategoryPermissions.spaceId, spaceId), eq(categories.status, 'active')));

    const permMap = new Map<string, string[]>();
    for (const p of perms) {
      const existing = permMap.get(p.membershipId) ?? [];
      existing.push(p.categoryId);
      permMap.set(p.membershipId, existing);
    }

    return members.map((m) => ({
      ...m,
      grantedCategoryIds: permMap.get(m.membershipId) ?? []
    }));
  }

  async countRecentFailedInviteAttempts(db: DbExecutor, userId: string, since: Date): Promise<number> {
    const [row] = await db
      .select({ total: count() })
      .from(inviteCodeAttempts)
      .where(
        and(
          eq(inviteCodeAttempts.userId, userId),
          eq(inviteCodeAttempts.succeeded, false),
          gt(inviteCodeAttempts.attemptedAt, since)
        )
      );
    return Number(row?.total ?? 0);
  }

  async logInviteAttempt(db: DbExecutor, userId: string, succeeded: boolean): Promise<void> {
    await db.insert(inviteCodeAttempts).values({ userId, succeeded });
  }

  async findInviteByHash(db: DbExecutor, codeHash: string) {
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.codeHash, codeHash)).limit(1);
    return row ?? null;
  }

  async findInviteById(db: DbExecutor, inviteId: string) {
    const [row] = await db.select().from(inviteCodes).where(eq(inviteCodes.id, inviteId)).limit(1);
    return row ?? null;
  }

  async claimInviteAtomically(
    tx: DbExecutor,
    inviteId: string,
    usedBy: string,
    now: Date = new Date()
  ): Promise<boolean> {
    const updated = await tx
      .update(inviteCodes)
      .set({ status: 'used', usedBy, usedAt: now, updatedAt: now })
      .where(and(eq(inviteCodes.id, inviteId), eq(inviteCodes.status, 'active'), gt(inviteCodes.expiresAt, now)))
      .returning({ id: inviteCodes.id });
    return updated.length > 0;
  }

  async deleteMemberPermissions(tx: DbExecutor, spaceId: string, membershipId: string): Promise<void> {
    await tx
      .delete(memberCategoryPermissions)
      .where(
        and(eq(memberCategoryPermissions.spaceId, spaceId), eq(memberCategoryPermissions.membershipId, membershipId))
      );
  }

  async createMemberMembership(tx: DbExecutor, spaceId: string, userId: string) {
    const [created] = await tx
      .insert(spaceMemberships)
      .values({ spaceId, userId, role: 'member', status: 'active' })
      .returning();
    return created;
  }

  async removeMembership(tx: DbExecutor, spaceId: string, membershipId: string): Promise<void> {
    await tx
      .update(spaceMemberships)
      .set({ status: 'removed', removedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(spaceMemberships.id, membershipId), eq(spaceMemberships.spaceId, spaceId)));

    await this.deleteMemberPermissions(tx, spaceId, membershipId);
  }

  async applyMembershipTierUpdate(
    tx: DbExecutor,
    membershipId: string,
    role: 'owner' | 'member',
    status: 'active' | 'suspended'
  ): Promise<void> {
    await tx
      .update(spaceMemberships)
      .set({
        role,
        status,
        suspendedAt: status === 'suspended' ? new Date() : null,
        updatedAt: new Date()
      })
      .where(eq(spaceMemberships.id, membershipId));
  }

  async updateSpaceOwner(tx: DbExecutor, spaceId: string, ownerUserId: string): Promise<void> {
    await tx.update(sharedSpaces).set({ ownerUserId, updatedAt: new Date() }).where(eq(sharedSpaces.id, spaceId));
  }

  async updateWalletStatus(tx: DbExecutor, walletId: string, status: 'active' | 'blocked' | 'archived'): Promise<void> {
    await tx.update(wallets).set({ status, updatedAt: new Date() }).where(eq(wallets.id, walletId));
  }

  async countActiveInvites(db: DbExecutor, spaceId: string): Promise<number> {
    const [row] = await db
      .select({ total: count() })
      .from(inviteCodes)
      .where(
        and(eq(inviteCodes.spaceId, spaceId), eq(inviteCodes.status, 'active'), gt(inviteCodes.expiresAt, new Date()))
      );
    return Number(row?.total ?? 0);
  }

  async findLatestInviteCreatedAt(db: DbExecutor, spaceId: string): Promise<Date | null> {
    const [row] = await db
      .select({ createdAt: inviteCodes.createdAt })
      .from(inviteCodes)
      .where(eq(inviteCodes.spaceId, spaceId))
      .orderBy(desc(inviteCodes.createdAt))
      .limit(1);
    return row?.createdAt ?? null;
  }

  async createInviteCode(
    tx: DbExecutor,
    input: {
      spaceId: string;
      codeHash: string;
      codePrefix: string;
      expiresAt: Date;
      createdBy: string;
    }
  ) {
    const [created] = await tx.insert(inviteCodes).values(input).returning();
    return created;
  }

  async listSpaceInvites(db: DbExecutor, spaceId: string) {
    return db
      .select({
        id: inviteCodes.id,
        codePrefix: inviteCodes.codePrefix,
        status: inviteCodes.status,
        expiresAt: inviteCodes.expiresAt,
        createdAt: inviteCodes.createdAt,
        usedAt: inviteCodes.usedAt,
        usedBy: inviteCodes.usedBy
      })
      .from(inviteCodes)
      .where(eq(inviteCodes.spaceId, spaceId))
      .orderBy(desc(inviteCodes.createdAt))
      .limit(100);
  }

  async revokeInvite(db: DbExecutor, spaceId: string, inviteId: string): Promise<boolean> {
    const now = new Date();
    const updated = await db
      .update(inviteCodes)
      .set({ status: 'revoked', revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(inviteCodes.id, inviteId),
          eq(inviteCodes.spaceId, spaceId),
          eq(inviteCodes.status, 'active'),
          gt(inviteCodes.expiresAt, now)
        )
      )
      .returning({ id: inviteCodes.id });
    return updated.length > 0;
  }
}
