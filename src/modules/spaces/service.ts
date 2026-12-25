import { getDb } from '../../config/db';
import { DEFAULT_TIER_CONFIGS, PlanTier } from '../../config/tiers';
import { AppDb, DbExecutor } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import {
  computeAdditionalWalletStatusesForTier,
  computeMemberStatusesForTier
} from '../../shared/domain/tierEnforcement';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolation } from '../../shared/errors/pgErrors';
import {
  dispatchFcmBestEffort,
  insertSpaceNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { generateInviteCode, hashSecret, normalizeInviteCode } from '../../shared/security/tokens';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { loadLiveSpaceContextFromDb, SpacesRepository } from './repository';
import { CreateSpaceBody, JoinSpaceBody, RenameSpaceBody, TransferOwnershipBody } from './schema';

const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const INVITE_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const INVITE_CREATION_COOLDOWN_MS = 10 * 1000;
const MAX_FAILED_INVITE_ATTEMPTS = 5;
const MAX_ACTIVE_INVITES_PER_SPACE = 5;

function safeDisplayLabel(displayName: string | null | undefined): string {
  const trimmed = displayName?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : 'A member';
}

export class SpacesService {
  constructor(
    private readonly repo: SpacesRepository = new SpacesRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async createSpace(actor: AuthUser, body: CreateSpaceBody) {
    const db = await this.dbProvider();
    await this.repo.ensureUserExists(db, actor.id, actor.email, {
      displayName: actor.displayName ?? null,
      photoUrl: actor.photoUrl ?? null
    });

    try {
      return await db.transaction(async (tx) => {
        const { planTier } = await this.repo.lockUserRow(tx, actor.id);
        const existing = await loadLiveSpaceContextFromDb(tx, actor.id);
        if (existing) {
          throw new AppError(ErrorCodes.USER_ALREADY_IN_SPACE, 409, 'User already belongs to a Shared Space');
        }

        const tierConfig = (await this.repo.findTierConfig(tx, planTier)) ?? DEFAULT_TIER_CONFIGS[planTier];

        const space = await this.repo.createSpaceWithDefaults(tx, {
          name: body.name,
          ownerUserId: actor.id
        });

        return {
          id: space.id,
          name: space.name,
          ownerUserId: space.ownerUserId,
          ownerTier: planTier,
          limits: {
            additionalWalletLimit: tierConfig.additionalWalletLimit,
            maxMembers: tierConfig.maxMembers
          },
          callerRole: 'owner' as const,
          callerStatus: 'active' as const,
          createdAt: space.createdAt.toISOString()
        };
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.USER_ALREADY_IN_SPACE, 409, 'User already belongs to a Shared Space');
      }
      throw err;
    }
  }

  async getSpace(space: SpaceContext) {
    const db = await this.dbProvider();
    const overview = await this.repo.getSpaceOverview(db, space.spaceId);
    if (!overview) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Shared Space not found');
    }

    const ownerTier = overview.ownerTier as PlanTier;
    const tierConfig = (await this.repo.findTierConfig(db, ownerTier)) ?? DEFAULT_TIER_CONFIGS[ownerTier];
    const [walletRows, memberRows] = await Promise.all([
      this.repo.listSpaceWalletsForTier(db, space.spaceId),
      this.repo.listSpaceMembershipsCore(db, space.spaceId)
    ]);

    return {
      id: overview.id,
      name: overview.name,
      ownerUserId: overview.ownerUserId,
      ownerTier,
      limits: {
        additionalWalletLimit: tierConfig.additionalWalletLimit,
        maxMembers: tierConfig.maxMembers
      },
      usage: {
        activeAdditionalWallets: walletRows.filter((w) => !w.isDefault && w.status === 'active').length,
        blockedAdditionalWallets: walletRows.filter((w) => !w.isDefault && w.status === 'blocked').length,
        activeMembers: memberRows.filter((m) => m.status === 'active').length,
        suspendedMembers: memberRows.filter((m) => m.status === 'suspended').length
      },
      callerRole: space.role,
      callerStatus: space.status,
      createdAt: overview.createdAt.toISOString()
    };
  }

  async renameSpace(space: SpaceContext, actor: AuthUser, body: RenameSpaceBody) {
    const db = await this.dbProvider();
    await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      await this.repo.updateSpaceName(tx, space.spaceId, body.name);
    });
    return this.getSpace(space);
  }

  async joinSpace(actor: AuthUser, body: JoinSpaceBody) {
    const db = await this.dbProvider();
    await this.repo.ensureUserExists(db, actor.id, actor.email, {
      displayName: actor.displayName ?? null,
      photoUrl: actor.photoUrl ?? null
    });

    const codeHash = hashSecret(normalizeInviteCode(body.code));

    // Serialize invite attempt rate-limit check & failure logging under user row lock
    const invite = await db.transaction(async (tx) => {
      await this.repo.lockUserRow(tx, actor.id);

      const existingMembership = await loadLiveSpaceContextFromDb(tx, actor.id);
      if (existingMembership) {
        throw new AppError(ErrorCodes.USER_ALREADY_IN_SPACE, 409, 'User already belongs to a Shared Space');
      }

      const windowStart = new Date(Date.now() - INVITE_ATTEMPT_WINDOW_MS);
      const recentFailures = await this.repo.countRecentFailedInviteAttempts(tx, actor.id, windowStart);
      if (recentFailures >= MAX_FAILED_INVITE_ATTEMPTS) {
        throw new AppError(
          ErrorCodes.RATE_LIMIT_EXCEEDED,
          429,
          'Too many invalid invite code attempts; try again later',
          { retryAfterSeconds: 900 }
        );
      }

      const found = await this.repo.findInviteByHash(tx, codeHash);
      if (!found) {
        await this.repo.logInviteAttempt(tx, actor.id, false);
        return { kind: 'invalid' as const };
      }
      if (found.status === 'used') {
        await this.repo.logInviteAttempt(tx, actor.id, false);
        return { kind: 'used' as const };
      }
      if (found.status === 'revoked') {
        await this.repo.logInviteAttempt(tx, actor.id, false);
        return { kind: 'revoked' as const };
      }
      if (found.status === 'expired' || found.expiresAt.getTime() <= Date.now()) {
        await this.repo.logInviteAttempt(tx, actor.id, false);
        return { kind: 'expired' as const };
      }

      return { kind: 'ok' as const, invite: found };
    });

    if (invite.kind === 'invalid') {
      throw new AppError(ErrorCodes.INVITE_CODE_INVALID, 404, 'Invite code not found');
    }
    if (invite.kind === 'used') {
      throw new AppError(ErrorCodes.INVITE_CODE_USED, 409, 'Invite code has already been used');
    }
    if (invite.kind === 'revoked') {
      throw new AppError(ErrorCodes.INVITE_CODE_REVOKED, 409, 'Invite code has been revoked');
    }
    if (invite.kind === 'expired') {
      throw new AppError(ErrorCodes.INVITE_CODE_EXPIRED, 409, 'Invite code has expired');
    }

    const activeInvite = invite.invite;
    let notificationToPush: PersistedSpaceNotification | null = null;
    let joinedContext: {
      membershipId: string;
      spaceId: string;
      spaceName: string;
      role: 'member';
      status: 'active';
      ownerTier: PlanTier;
    };

    try {
      joinedContext = await db.transaction(async (tx) => {
        await this.repo.lockSpaceRow(tx, activeInvite.spaceId);

        const doubleCheck = await loadLiveSpaceContextFromDb(tx, actor.id);
        if (doubleCheck) {
          throw new AppError(ErrorCodes.USER_ALREADY_IN_SPACE, 409, 'User already belongs to a Shared Space');
        }

        const overview = await this.repo.getSpaceOverview(tx, activeInvite.spaceId);
        if (!overview) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Shared Space not found');
        }

        const ownerTier = overview.ownerTier as PlanTier;
        const tierConfig = (await this.repo.findTierConfig(tx, ownerTier)) ?? DEFAULT_TIER_CONFIGS[ownerTier];
        const members = await this.repo.listSpaceMembershipsCore(tx, activeInvite.spaceId);
        if (members.length >= tierConfig.maxMembers) {
          throw new AppError(
            ErrorCodes.TIER_LIMIT_EXCEEDED,
            422,
            'Shared Space has reached maximum member quota for Owner tier'
          );
        }

        const now = new Date();
        const claimed = await this.repo.claimInviteAtomically(tx, activeInvite.id, actor.id, now);
        if (!claimed) {
          const latest = await this.repo.findInviteById(tx, activeInvite.id);
          if (latest?.status === 'revoked') {
            throw new AppError(ErrorCodes.INVITE_CODE_REVOKED, 409, 'Invite code has been revoked');
          }
          if (latest && (latest.status === 'expired' || latest.expiresAt.getTime() <= now.getTime())) {
            throw new AppError(ErrorCodes.INVITE_CODE_EXPIRED, 409, 'Invite code has expired');
          }
          throw new AppError(ErrorCodes.INVITE_CODE_USED, 409, 'Invite code has already been used');
        }

        const membership = await this.repo.createMemberMembership(tx, activeInvite.spaceId, actor.id);
        await this.repo.logInviteAttempt(tx, actor.id, true);

        notificationToPush = await insertSpaceNotificationInTx(tx, {
          spaceId: activeInvite.spaceId,
          eventType: 'space_member_joined',
          priority: 'medium',
          title: 'New member joined Shared Space',
          message: `${safeDisplayLabel(actor.displayName)} joined ${overview.name}.`,
          relatedEntityType: 'space_membership',
          relatedEntityId: membership.id
        });

        return {
          membershipId: membership.id,
          spaceId: activeInvite.spaceId,
          spaceName: overview.name,
          role: 'member' as const,
          status: 'active' as const,
          ownerTier
        };
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.USER_ALREADY_IN_SPACE, 409, 'User already belongs to a Shared Space');
      }
      throw err;
    }

    await dispatchFcmBestEffort(db, notificationToPush);
    return joinedContext;
  }

  async leaveSpace(space: SpaceContext, actor: AuthUser) {
    const db = await this.dbProvider();
    let notificationToPush: PersistedSpaceNotification | null = null;

    await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: false,
        requireActive: false
      });
      if (liveSpace.role === 'owner') {
        throw new AppError(
          ErrorCodes.OWNER_LEAVE_REQUIRES_TRANSFER,
          422,
          'Owner must transfer ownership before leaving Shared Space'
        );
      }

      const members = await this.repo.listSpaceMembershipsCore(tx, space.spaceId);
      const caller = members.find((m) => m.userId === actor.id);
      if (!caller) {
        throw new AppError(ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, 403, 'Not a space member');
      }
      if (caller.role === 'owner') {
        throw new AppError(
          ErrorCodes.OWNER_LEAVE_REQUIRES_TRANSFER,
          422,
          'Owner must transfer ownership before leaving Shared Space'
        );
      }

      await this.repo.removeMembership(tx, space.spaceId, caller.membershipId);
      await this.reconcileMembersAfterDeparture(tx, space.spaceId, liveSpace.ownerTier);

      notificationToPush = await insertSpaceNotificationInTx(tx, {
        spaceId: space.spaceId,
        eventType: 'space_member_left',
        priority: 'low',
        title: 'Member left Shared Space',
        message: `${safeDisplayLabel(caller.displayName)} left the Shared Space.`
      });
    });

    await dispatchFcmBestEffort(db, notificationToPush);
    return { left: true };
  }

  async listMembers(space: SpaceContext) {
    const db = await this.dbProvider();
    const members = await this.repo.listSpaceMembershipsDetailed(db, space.spaceId);
    return members.map((m) => ({
      membershipId: m.membershipId,
      userId: m.userId,
      displayName: m.displayName,
      email: m.email,
      role: m.role,
      status: m.status,
      joinedAt: m.joinedAt.toISOString(),
      grantedCategoryIds: m.grantedCategoryIds
    }));
  }

  async removeMember(space: SpaceContext, actor: AuthUser, membershipId: string) {
    const db = await this.dbProvider();
    let notificationToPush: PersistedSpaceNotification | null = null;

    await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const members = await this.repo.listSpaceMembershipsCore(tx, space.spaceId);
      const target = members.find((m) => m.membershipId === membershipId);
      if (!target) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Member not found');
      }
      if (target.role === 'owner') {
        throw new AppError(ErrorCodes.FORBIDDEN, 403, 'Owner cannot remove themselves');
      }

      await this.repo.removeMembership(tx, space.spaceId, target.membershipId);
      await this.reconcileMembersAfterDeparture(tx, space.spaceId, liveSpace.ownerTier);

      notificationToPush = await insertSpaceNotificationInTx(tx, {
        spaceId: space.spaceId,
        eventType: 'space_member_removed',
        priority: 'medium',
        title: 'Member removed from Shared Space',
        message: `${safeDisplayLabel(target.displayName)} was removed from the Shared Space.`
      });
    });

    await dispatchFcmBestEffort(db, notificationToPush);
    return { deleted: true, id: membershipId };
  }

  async transferOwnership(space: SpaceContext, actor: AuthUser, body: TransferOwnershipBody) {
    const db = await this.dbProvider();
    let notificationToPush: PersistedSpaceNotification | null = null;

    const result = await db.transaction(async (tx) => {
      const spaceRow = await this.repo.lockSpaceRow(tx, space.spaceId);
      if (!spaceRow) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Shared Space not found');
      }

      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });

      const members = await this.repo.listSpaceMembershipsCore(tx, space.spaceId);
      const target = members.find((m) => m.membershipId === body.targetMembershipId);
      if (!target) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Target member not found');
      }
      if (target.role === 'owner') {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Target member is already the Owner');
      }

      const currentTier = liveSpace.ownerTier;
      const targetTier = target.planTier;
      const targetTierConfig = (await this.repo.findTierConfig(tx, targetTier)) ?? DEFAULT_TIER_CONFIGS[targetTier];

      const nextMembers = computeMemberStatusesForTier(
        members.map((m) => ({ id: m.membershipId, role: m.role, joinedAt: m.joinedAt })),
        target.membershipId,
        targetTierConfig.maxMembers
      );

      const spaceWallets = await this.repo.listSpaceWalletsForTier(tx, space.spaceId);
      const nextWallets = computeAdditionalWalletStatusesForTier(
        spaceWallets.map((w) => ({
          id: w.id,
          isDefault: w.isDefault,
          status: w.status as 'active' | 'blocked' | 'archived',
          createdAt: w.createdAt
        })),
        targetTierConfig.additionalWalletLimit
      );

      const existingMemberMap = new Map(members.map((m) => [m.membershipId, m]));
      const existingWalletMap = new Map(spaceWallets.map((w) => [w.id, w]));

      const membersToSuspend = nextMembers.filter(
        (m) => existingMemberMap.get(m.id)?.status === 'active' && m.status === 'suspended'
      ).length;
      const walletsToBlock = nextWallets.filter(
        (w) => existingWalletMap.get(w.id)?.status === 'active' && w.status === 'blocked'
      ).length;

      const isDowngrade = membersToSuspend > 0 || walletsToBlock > 0;
      if (isDowngrade && !body.confirmDowngrade) {
        throw new AppError(
          ErrorCodes.DOWNGRADE_CONFIRMATION_REQUIRED,
          400,
          'Ownership transfer triggers tier downgrade; confirmDowngrade=true is required',
          { currentTier, targetTier, walletsToBlock, membersToSuspend }
        );
      }

      await this.repo.updateSpaceOwner(tx, space.spaceId, target.userId);

      // Demote non-owners BEFORE promoting the new Owner to satisfy uq_space_memberships_one_owner_per_space.
      const orderedMembers = [
        ...nextMembers.filter((m) => m.role !== 'owner'),
        ...nextMembers.filter((m) => m.role === 'owner')
      ];
      for (const m of orderedMembers) {
        const prev = existingMemberMap.get(m.id);
        if (!prev || prev.role !== m.role || prev.status !== m.status) {
          await this.repo.applyMembershipTierUpdate(tx, m.id, m.role, m.status);
        }
      }

      // Clear stale member category grants on the newly promoted Owner
      await this.repo.deleteMemberPermissions(tx, space.spaceId, target.membershipId);

      for (const w of nextWallets) {
        const prev = existingWalletMap.get(w.id);
        if (!prev || prev.status !== w.status) {
          await this.repo.updateWalletStatus(tx, w.id, w.status);
        }
      }

      notificationToPush = await insertSpaceNotificationInTx(tx, {
        spaceId: space.spaceId,
        eventType: 'space_ownership_transferred',
        priority: 'high',
        title: 'Shared Space ownership transferred',
        message: `${safeDisplayLabel(target.displayName)} is now the Shared Space Owner.`
      });

      return {
        newOwnerMembershipId: target.membershipId,
        walletsBlocked: walletsToBlock,
        membersSuspended: membersToSuspend
      };
    });

    await dispatchFcmBestEffort(db, notificationToPush);
    return result;
  }

  async createInvite(space: SpaceContext, actor: AuthUser) {
    const db = await this.dbProvider();
    return db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const tierConfig =
        (await this.repo.findTierConfig(tx, liveSpace.ownerTier)) ?? DEFAULT_TIER_CONFIGS[liveSpace.ownerTier];

      const members = await this.repo.listSpaceMembershipsCore(tx, space.spaceId);
      if (members.length >= tierConfig.maxMembers) {
        throw new AppError(
          ErrorCodes.TIER_LIMIT_EXCEEDED,
          422,
          'Cannot create invite: space has reached maximum member limit'
        );
      }

      const activeInvites = await this.repo.countActiveInvites(tx, space.spaceId);
      if (activeInvites >= MAX_ACTIVE_INVITES_PER_SPACE) {
        throw new AppError(
          ErrorCodes.RATE_LIMIT_EXCEEDED,
          429,
          'Maximum active unredeemed invites reached; revoke an old invite first',
          { retryAfterSeconds: 60 }
        );
      }

      const latestInviteAt = await this.repo.findLatestInviteCreatedAt(tx, space.spaceId);
      if (latestInviteAt) {
        const elapsedMs = Date.now() - latestInviteAt.getTime();
        if (elapsedMs < INVITE_CREATION_COOLDOWN_MS) {
          const retryAfterSeconds = Math.max(1, Math.ceil((INVITE_CREATION_COOLDOWN_MS - elapsedMs) / 1000));
          throw new AppError(
            ErrorCodes.RATE_LIMIT_EXCEEDED,
            429,
            'Please wait briefly before generating another invite code',
            { retryAfterSeconds }
          );
        }
      }

      const generated = generateInviteCode();
      const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
      const created = await this.repo.createInviteCode(tx, {
        spaceId: space.spaceId,
        codeHash: generated.codeHash,
        codePrefix: generated.codePrefix,
        expiresAt,
        createdBy: actor.id
      });

      return {
        id: created.id,
        code: generated.code,
        codePrefix: created.codePrefix,
        status: created.status,
        expiresAt: created.expiresAt.toISOString()
      };
    });
  }

  async listInvites(space: SpaceContext) {
    const db = await this.dbProvider();
    const invites = await this.repo.listSpaceInvites(db, space.spaceId);
    const nowMs = Date.now();
    return invites.map((inv) => ({
      id: inv.id,
      codePrefix: inv.codePrefix,
      status: inv.status === 'active' && inv.expiresAt.getTime() <= nowMs ? 'expired' : inv.status,
      expiresAt: inv.expiresAt.toISOString(),
      createdAt: inv.createdAt.toISOString(),
      usedAt: inv.usedAt ? inv.usedAt.toISOString() : null,
      usedBy: inv.usedBy
    }));
  }

  async revokeInvite(space: SpaceContext, actor: AuthUser, inviteId: string) {
    const db = await this.dbProvider();
    return db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const revoked = await this.repo.revokeInvite(tx, space.spaceId, inviteId);
      if (!revoked) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Active invite code not found');
      }
      return { deleted: true, id: inviteId };
    });
  }

  private async reconcileMembersAfterDeparture(tx: DbExecutor, spaceId: string, ownerTier: PlanTier): Promise<void> {
    const tierConfig = (await this.repo.findTierConfig(tx, ownerTier)) ?? DEFAULT_TIER_CONFIGS[ownerTier];
    const remaining = await this.repo.listSpaceMembershipsCore(tx, spaceId);
    const owner = remaining.find((m) => m.role === 'owner');
    if (!owner) return;

    const existingMap = new Map(remaining.map((m) => [m.membershipId, m]));
    const recomputed = computeMemberStatusesForTier(
      remaining.map((m) => ({ id: m.membershipId, role: m.role, joinedAt: m.joinedAt })),
      owner.membershipId,
      tierConfig.maxMembers
    );
    for (const next of recomputed) {
      const prev = existingMap.get(next.id);
      if (!prev || prev.role !== next.role || prev.status !== next.status) {
        await this.repo.applyMembershipTierUpdate(tx, next.id, next.role, next.status);
      }
    }
  }
}
