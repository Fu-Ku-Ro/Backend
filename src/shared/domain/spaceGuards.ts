import { and, eq, inArray, sql } from 'drizzle-orm';
import { PlanTier } from '../../config/tiers';
import { DbExecutor, sharedSpaces, spaceJobIdempotency, spaceMemberships, users } from '../../db';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import { SpaceContext } from '../types/express';

export interface VerifyLiveSpaceAccessOptions {
  requireOwner?: boolean;
  requireActive?: boolean;
}

export interface SpaceGuardExecutor {
  verifyLiveSpaceAccess(
    tx: DbExecutor,
    spaceId: string,
    actorUserId: string,
    opts?: VerifyLiveSpaceAccessOptions
  ): Promise<SpaceContext>;
  isMonthSealed(db: DbExecutor, spaceId: string, yearMonth: string): Promise<boolean>;
  assertMonthNotSealed(tx: DbExecutor, spaceId: string, yearMonth: string): Promise<void>;
}

type LiveAccessRow = {
  space_id: string;
  role: 'owner' | 'member';
  status: 'active' | 'suspended';
  owner_tier: PlanTier;
  user_is_active: boolean;
};

/**
 * Default PostgreSQL-backed guard enforcing live in-transaction membership/role/tier/active checks
 * and 23:59 WIB month-end sealed period locks.
 */
export class SpaceGuardRepository implements SpaceGuardExecutor {
  async verifyLiveSpaceAccess(
    tx: DbExecutor,
    spaceId: string,
    actorUserId: string,
    opts: VerifyLiveSpaceAccessOptions = {}
  ): Promise<SpaceContext> {
    const rows = await tx.execute<LiveAccessRow>(
      sql`SELECT
            sm.space_id,
            sm.role,
            sm.status,
            owner_u.plan_tier AS owner_tier,
            member_u.is_active AS user_is_active
          FROM ${spaceMemberships} sm
          INNER JOIN ${sharedSpaces} ss ON ss.id = sm.space_id
          INNER JOIN ${users} owner_u ON owner_u.id = ss.owner_user_id
          INNER JOIN ${users} member_u ON member_u.id = sm.user_id
          WHERE sm.space_id = ${spaceId}
            AND sm.user_id = ${actorUserId}
            AND sm.status IN ('active', 'suspended')
          LIMIT 1`
    );

    const row = rows[0];
    if (!row) {
      throw new AppError(ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, 403, 'Active or suspended space membership is required');
    }

    if (!row.user_is_active) {
      throw new AppError(ErrorCodes.FORBIDDEN, 403, 'User account is deactivated');
    }

    if (opts.requireActive && row.status === 'suspended') {
      throw new AppError(
        ErrorCodes.MEMBER_SUSPENDED_READ_ONLY,
        403,
        'Suspended members have read-only access due to Owner tier limits'
      );
    }

    if (opts.requireOwner && row.role !== 'owner') {
      throw new AppError(ErrorCodes.OWNER_ROLE_REQUIRED, 403, 'Shared Space Owner role is required');
    }

    return {
      spaceId: row.space_id,
      role: row.role,
      status: row.status,
      ownerTier: row.owner_tier
    };
  }

  async isMonthSealed(db: DbExecutor, spaceId: string, yearMonth: string): Promise<boolean> {
    const [row] = await db
      .select({ periodKey: spaceJobIdempotency.periodKey })
      .from(spaceJobIdempotency)
      .where(
        and(
          eq(spaceJobIdempotency.spaceId, spaceId),
          eq(spaceJobIdempotency.jobType, 'month_end_reset'),
          eq(spaceJobIdempotency.periodKey, yearMonth)
        )
      )
      .limit(1);
    return Boolean(row);
  }

  async assertMonthNotSealed(tx: DbExecutor, spaceId: string, yearMonth: string): Promise<void> {
    if (await this.isMonthSealed(tx, spaceId, yearMonth)) {
      throw new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Monthly period has already been closed by month-end reset');
    }
  }
}

export async function loadActiveSpaceMemberIds(tx: DbExecutor, spaceId: string): Promise<string[]> {
  const rows = await tx
    .select({ userId: spaceMemberships.userId })
    .from(spaceMemberships)
    .where(and(eq(spaceMemberships.spaceId, spaceId), inArray(spaceMemberships.status, ['active', 'suspended'])));
  return rows.map((r) => r.userId);
}
