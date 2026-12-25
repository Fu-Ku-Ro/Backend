import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DbExecutor, fcmTokens, sharedSpaces, spaceMemberships, userApiKeys, users } from '../../db';
import { PlanTier } from '../../config/tiers';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolationOn } from '../../shared/errors/pgErrors';

export interface UserProfileRow {
  id: string;
  email: string;
  displayName: string | null;
  photoUrl: string | null;
  planTier: PlanTier;
  isActive: boolean;
  notificationPreferences: { budgetWarnings: boolean; debtReminders: boolean; push: boolean };
}

export interface UserSpaceMembershipSummary {
  membershipId: string;
  spaceId: string;
  spaceName: string;
  role: 'owner' | 'member';
  status: 'active' | 'suspended';
  ownerTier: PlanTier;
}

export class AuthRepository {
  async lockUserRow(tx: DbExecutor, userId: string): Promise<void> {
    await tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
  }

  async upsertUserOnAccess(
    db: DbExecutor,
    id: string,
    email: string,
    defaults?: { displayName?: string | null; photoUrl?: string | null }
  ): Promise<UserProfileRow> {
    const [existing] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (existing) {
      if (existing.email !== email) {
        try {
          const [synced] = await db
            .update(users)
            .set({ email, lastLoginAt: new Date(), updatedAt: new Date() })
            .where(eq(users.id, id))
            .returning();
          return {
            id: synced.id,
            email: synced.email,
            displayName: synced.displayName,
            photoUrl: synced.photoUrl,
            planTier: synced.planTier as PlanTier,
            isActive: synced.isActive,
            notificationPreferences: synced.notificationPreferences
          };
        } catch (err) {
          if (isUniqueViolationOn(err, 'users_email_unique')) {
            throw new AppError(
              ErrorCodes.DUPLICATE_RESOURCE,
              409,
              'Email address is already associated with another account'
            );
          }
          throw err;
        }
      }
      return {
        id: existing.id,
        email: existing.email,
        displayName: existing.displayName,
        photoUrl: existing.photoUrl,
        planTier: existing.planTier as PlanTier,
        isActive: existing.isActive,
        notificationPreferences: existing.notificationPreferences
      };
    }

    try {
      const [created] = await db
        .insert(users)
        .values({
          id,
          email,
          displayName: defaults?.displayName ?? null,
          photoUrl: defaults?.photoUrl ?? null,
          planTier: 'free'
        })
        .onConflictDoUpdate({
          target: users.id,
          set: { email, lastLoginAt: new Date(), updatedAt: new Date() }
        })
        .returning();

      return {
        id: created.id,
        email: created.email,
        displayName: created.displayName,
        photoUrl: created.photoUrl,
        planTier: created.planTier as PlanTier,
        isActive: created.isActive,
        notificationPreferences: created.notificationPreferences
      };
    } catch (err) {
      if (isUniqueViolationOn(err, 'users_email_unique')) {
        throw new AppError(
          ErrorCodes.DUPLICATE_RESOURCE,
          409,
          'Email address is already associated with another account'
        );
      }
      throw err;
    }
  }

  async findSpaceMembershipSummary(db: DbExecutor, userId: string): Promise<UserSpaceMembershipSummary | null> {
    const [row] = await db
      .select({
        membershipId: spaceMemberships.id,
        spaceId: sharedSpaces.id,
        spaceName: sharedSpaces.name,
        role: spaceMemberships.role,
        status: spaceMemberships.status,
        ownerTier: users.planTier
      })
      .from(spaceMemberships)
      .innerJoin(sharedSpaces, eq(sharedSpaces.id, spaceMemberships.spaceId))
      .innerJoin(users, eq(users.id, sharedSpaces.ownerUserId))
      .where(and(eq(spaceMemberships.userId, userId), inArray(spaceMemberships.status, ['active', 'suspended'])))
      .limit(1);

    if (!row) {
      return null;
    }

    return {
      membershipId: row.membershipId,
      spaceId: row.spaceId,
      spaceName: row.spaceName,
      role: row.role as 'owner' | 'member',
      status: row.status as 'active' | 'suspended',
      ownerTier: row.ownerTier as PlanTier
    };
  }

  async updateUserProfile(
    db: DbExecutor,
    userId: string,
    patch: Partial<{
      displayName: string | null;
      photoUrl: string | null;
      notificationPreferences: { budgetWarnings: boolean; debtReminders: boolean; push: boolean };
    }>
  ): Promise<UserProfileRow> {
    const [updated] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();

    return {
      id: updated.id,
      email: updated.email,
      displayName: updated.displayName,
      photoUrl: updated.photoUrl,
      planTier: updated.planTier as PlanTier,
      isActive: updated.isActive,
      notificationPreferences: updated.notificationPreferences
    };
  }

  async findFcmTokenOwner(db: DbExecutor, token: string): Promise<string | null> {
    const [row] = await db
      .select({ userId: fcmTokens.userId })
      .from(fcmTokens)
      .where(eq(fcmTokens.token, token))
      .limit(1);
    return row?.userId ?? null;
  }

  async countFcmTokensByUser(db: DbExecutor, userId: string): Promise<number> {
    const [row] = await db.select({ total: count() }).from(fcmTokens).where(eq(fcmTokens.userId, userId));
    return Number(row?.total ?? 0);
  }

  async upsertFcmToken(
    db: DbExecutor,
    userId: string,
    token: string,
    deviceType: 'android' | 'ios' | 'web'
  ): Promise<void> {
    await db
      .insert(fcmTokens)
      .values({ userId, token, deviceType })
      .onConflictDoUpdate({
        target: fcmTokens.token,
        set: { userId, deviceType, updatedAt: new Date() }
      });
  }

  async deleteFcmToken(db: DbExecutor, userId: string, token: string): Promise<boolean> {
    const deleted = await db
      .delete(fcmTokens)
      .where(and(eq(fcmTokens.userId, userId), eq(fcmTokens.token, token)))
      .returning({ id: fcmTokens.id });
    return deleted.length > 0;
  }

  async listApiKeys(db: DbExecutor, userId: string) {
    return db
      .select({
        id: userApiKeys.id,
        name: userApiKeys.name,
        keyPrefix: userApiKeys.keyPrefix,
        scopes: userApiKeys.scopes,
        lastUsedAt: userApiKeys.lastUsedAt,
        revokedAt: userApiKeys.revokedAt,
        createdAt: userApiKeys.createdAt
      })
      .from(userApiKeys)
      .where(eq(userApiKeys.userId, userId))
      .orderBy(desc(userApiKeys.createdAt))
      .limit(100);
  }

  async countActiveApiKeysByUser(db: DbExecutor, userId: string): Promise<number> {
    const [row] = await db
      .select({ total: count() })
      .from(userApiKeys)
      .where(and(eq(userApiKeys.userId, userId), isNull(userApiKeys.revokedAt)));
    return Number(row?.total ?? 0);
  }

  async createApiKey(db: DbExecutor, input: { userId: string; name: string; keyHash: string; keyPrefix: string }) {
    const [created] = await db
      .insert(userApiKeys)
      .values({
        userId: input.userId,
        name: input.name,
        keyHash: input.keyHash,
        keyPrefix: input.keyPrefix
      })
      .returning({
        id: userApiKeys.id,
        name: userApiKeys.name,
        keyPrefix: userApiKeys.keyPrefix,
        scopes: userApiKeys.scopes,
        createdAt: userApiKeys.createdAt
      });
    return created;
  }

  async revokeApiKey(db: DbExecutor, userId: string, keyId: string): Promise<boolean> {
    const updated = await db
      .update(userApiKeys)
      .set({ revokedAt: new Date() })
      .where(and(eq(userApiKeys.id, keyId), eq(userApiKeys.userId, userId), isNull(userApiKeys.revokedAt)))
      .returning({ id: userApiKeys.id });
    return updated.length > 0;
  }
}
