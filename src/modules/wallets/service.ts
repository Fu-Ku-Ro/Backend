import { getDb } from '../../config/db';
import { DEFAULT_TIER_CONFIGS } from '../../config/tiers';
import { AppDb } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { computeAdditionalWalletStatusesForTier } from '../../shared/domain/tierEnforcement';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolation } from '../../shared/errors/pgErrors';
import { buildPaginationMeta } from '../../shared/http/response';
import { assertSafeIdrSum } from '../../shared/money/idr';
import {
  dispatchFcmBestEffort,
  insertSpaceNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { assertDateInOpenWibMonth } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { WalletsRepository } from './repository';
import {
  CreateAdjustmentBody,
  CreateTransferBody,
  CreateWalletBody,
  ListWalletOpsQuery,
  ListWalletsQuery,
  UpdateWalletBody
} from './schema';

export class WalletsService {
  constructor(
    private readonly repo: WalletsRepository = new WalletsRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async listWallets(space: SpaceContext, query: ListWalletsQuery) {
    const db = await this.dbProvider();
    const rows = await this.repo.listBySpace(db, space.spaceId, query.includeArchived);
    return rows.map((w) => ({
      id: w.id,
      name: w.name,
      type: w.type,
      isDefault: w.isDefault,
      balance: Number(w.balance),
      status: w.status,
      description: w.description,
      createdAt: w.createdAt.toISOString()
    }));
  }

  async createWallet(space: SpaceContext, actor: AuthUser, body: CreateWalletBody) {
    const db = await this.dbProvider();

    try {
      return await db.transaction(async (tx) => {
        await this.repo.lockSpaceRow(tx, space.spaceId);
        const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
          requireOwner: true,
          requireActive: true
        });

        const tierConfig =
          (await this.repo.findTierConfig(tx, liveSpace.ownerTier)) ?? DEFAULT_TIER_CONFIGS[liveSpace.ownerTier];

        if (tierConfig.additionalWalletLimit !== null) {
          const allWallets = await this.repo.listBySpace(tx, space.spaceId, false);
          const additionalCount = allWallets.filter((w) => !w.isDefault).length;
          if (additionalCount >= tierConfig.additionalWalletLimit) {
            throw new AppError(
              ErrorCodes.TIER_LIMIT_EXCEEDED,
              422,
              'Additional wallet limit reached for Owner Plan Tier'
            );
          }
        }

        const created = await this.repo.createWallet(tx, {
          spaceId: space.spaceId,
          name: body.name,
          type: body.type,
          description: body.description
        });

        return {
          id: created.id,
          name: created.name,
          type: created.type,
          isDefault: created.isDefault,
          balance: Number(created.balance),
          status: created.status,
          description: created.description,
          createdAt: created.createdAt.toISOString()
        };
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.DUPLICATE_RESOURCE, 409, 'An active wallet with this name already exists');
      }
      throw err;
    }
  }

  async updateWallet(space: SpaceContext, actor: AuthUser, walletId: string, body: UpdateWalletBody) {
    const db = await this.dbProvider();
    try {
      const updated = await db.transaction(async (tx) => {
        await this.repo.lockSpaceRow(tx, space.spaceId);
        await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
          requireOwner: true,
          requireActive: true
        });
        const existing = await this.repo.findByIdInSpace(tx, space.spaceId, walletId);
        if (!existing) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Wallet not found');
        }
        if (existing.status === 'archived') {
          throw new AppError(ErrorCodes.WALLET_ARCHIVED, 422, 'Archived wallet cannot be modified');
        }
        return this.repo.updateWallet(tx, space.spaceId, walletId, body);
      });

      return {
        id: updated.id,
        name: updated.name,
        type: updated.type,
        isDefault: updated.isDefault,
        balance: Number(updated.balance),
        status: updated.status,
        description: updated.description,
        createdAt: updated.createdAt.toISOString()
      };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.DUPLICATE_RESOURCE, 409, 'An active wallet with this name already exists');
      }
      throw err;
    }
  }

  async archiveWallet(space: SpaceContext, actor: AuthUser, walletId: string) {
    const db = await this.dbProvider();
    await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const locked = await this.repo.lockWalletsInOrder(tx, space.spaceId, [walletId]);
      const wallet = locked[0];
      if (!wallet) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Wallet not found');
      }
      if (wallet.is_default) {
        throw new AppError(
          ErrorCodes.DEFAULT_WALLET_PROTECTED,
          422,
          'Default wallets (Cash, Bank, RDN) cannot be archived or deleted'
        );
      }
      if (wallet.status === 'archived') {
        throw new AppError(ErrorCodes.WALLET_ARCHIVED, 422, 'Wallet is already archived');
      }
      if (wallet.balance > 0) {
        throw new AppError(
          ErrorCodes.ARCHIVE_PRECONDITION_FAILED,
          422,
          'Wallet must have zero balance before archiving'
        );
      }
      if (wallet.type === 'rdn' && (await this.repo.hasActiveAssetHoldings(tx, space.spaceId, walletId))) {
        throw new AppError(
          ErrorCodes.ARCHIVE_PRECONDITION_FAILED,
          422,
          'RDN wallet cannot be archived while holding active assets'
        );
      }

      await this.repo.archiveWallet(tx, space.spaceId, walletId);

      // Re-activate earliest blocked additional wallet if space quota allows
      const tierConfig =
        (await this.repo.findTierConfig(tx, liveSpace.ownerTier)) ?? DEFAULT_TIER_CONFIGS[liveSpace.ownerTier];
      const remaining = await this.repo.listBySpace(tx, space.spaceId, true);
      const existingStatusMap = new Map(remaining.map((w) => [w.id, w.status]));
      const recomputed = computeAdditionalWalletStatusesForTier(
        remaining.map((w) => ({
          id: w.id,
          isDefault: w.isDefault,
          status: w.status as 'active' | 'blocked' | 'archived',
          createdAt: w.createdAt
        })),
        tierConfig.additionalWalletLimit
      );
      for (const next of recomputed) {
        if (existingStatusMap.get(next.id) !== next.status) {
          await this.repo.updateWalletStatus(tx, next.id, next.status);
        }
      }
    });

    return { id: walletId, status: 'archived' as const };
  }

  async listTransfers(space: SpaceContext, query: ListWalletOpsQuery) {
    const db = await this.dbProvider();
    const { items, totalItems } = await this.repo.listTransfers(db, space.spaceId, query);
    return {
      items: items.map((t) => ({
        id: t.id,
        sourceWalletId: t.sourceWalletId,
        destWalletId: t.destWalletId,
        amount: Number(t.amount),
        occurredDate: t.occurredDate,
        occurredAt: t.occurredAt.toISOString(),
        rdnConfirmed: t.rdnConfirmed,
        note: t.note,
        createdBy: t.createdBy,
        createdAt: t.createdAt.toISOString()
      })),
      meta: { pagination: buildPaginationMeta(query.page, query.limit, totalItems) }
    };
  }

  async createTransfer(space: SpaceContext, actor: AuthUser, body: CreateTransferBody) {
    if (body.sourceWalletId === body.destWalletId) {
      throw new AppError(
        ErrorCodes.SAME_WALLET_TRANSFER_INVALID,
        400,
        'Source and destination wallets must be different'
      );
    }
    assertDateInOpenWibMonth(body.occurredDate);

    const db = await this.dbProvider();
    let notificationToPush: PersistedSpaceNotification | null = null;

    const result = await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      await this.spaceGuard.assertMonthNotSealed(tx, space.spaceId, body.occurredDate.slice(0, 7));

      const locked = await this.repo.lockWalletsInOrder(tx, space.spaceId, [body.sourceWalletId, body.destWalletId]);

      const source = locked.find((w) => w.id === body.sourceWalletId);
      const dest = locked.find((w) => w.id === body.destWalletId);
      if (!source || !dest) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Wallet not found');
      }

      if (source.status === 'archived' || dest.status === 'archived') {
        throw new AppError(ErrorCodes.WALLET_ARCHIVED, 422, 'Archived wallet cannot participate in transfers');
      }
      if (source.status === 'blocked' || dest.status === 'blocked') {
        throw new AppError(ErrorCodes.WALLET_BLOCKED, 422, 'Blocked wallet cannot participate in transfers');
      }

      const involvesRdn = source.type === 'rdn' || dest.type === 'rdn';
      if (involvesRdn && !body.rdnConfirmed) {
        throw new AppError(
          ErrorCodes.RDN_CONFIRMATION_REQUIRED,
          400,
          'Transfers involving an RDN wallet require rdnConfirmed=true'
        );
      }

      if (source.balance < body.amount) {
        throw new AppError(
          ErrorCodes.INSUFFICIENT_WALLET_BALANCE,
          422,
          'Source wallet balance is insufficient for transfer',
          { walletId: source.id, available: source.balance, required: body.amount }
        );
      }

      const newSourceBalance = source.balance - body.amount;
      const newDestBalance = assertSafeIdrSum(dest.balance, body.amount, 'walletBalance');
      await this.repo.updateWalletBalance(tx, source.id, newSourceBalance);
      await this.repo.updateWalletBalance(tx, dest.id, newDestBalance);

      const transfer = await this.repo.insertTransfer(tx, {
        spaceId: space.spaceId,
        sourceWalletId: source.id,
        destWalletId: dest.id,
        amount: body.amount,
        occurredDate: body.occurredDate,
        occurredAt: new Date(),
        rdnConfirmed: involvesRdn ? body.rdnConfirmed : false,
        note: body.note,
        createdBy: actor.id
      });

      if (involvesRdn) {
        notificationToPush = await insertSpaceNotificationInTx(tx, {
          spaceId: space.spaceId,
          eventType: 'rdn_transfer_recorded',
          priority: 'high',
          title: 'RDN Wallet Transfer Recorded',
          message: `Transfer of Rp ${body.amount.toLocaleString('en-US')} between ${source.name} and ${dest.name}.`,
          relatedEntityType: 'wallet_transfer',
          relatedEntityId: transfer.id
        });
      }

      return {
        id: transfer.id,
        sourceWalletId: transfer.sourceWalletId,
        destWalletId: transfer.destWalletId,
        amount: Number(transfer.amount),
        occurredDate: transfer.occurredDate,
        occurredAt: transfer.occurredAt.toISOString(),
        rdnConfirmed: transfer.rdnConfirmed,
        note: transfer.note,
        createdBy: transfer.createdBy,
        sourceBalanceAfter: newSourceBalance,
        destBalanceAfter: newDestBalance,
        createdAt: transfer.createdAt.toISOString()
      };
    });

    await dispatchFcmBestEffort(db, notificationToPush);
    return result;
  }

  async listAdjustments(space: SpaceContext, query: ListWalletOpsQuery) {
    const db = await this.dbProvider();
    const { items, totalItems } = await this.repo.listAdjustments(db, space.spaceId, query);
    return {
      items: items.map((a) => ({
        id: a.id,
        walletId: a.walletId,
        previousBalance: Number(a.previousBalance),
        targetBalance: Number(a.targetBalance),
        deltaAmount: Number(a.deltaAmount),
        occurredDate: a.occurredDate,
        occurredAt: a.occurredAt.toISOString(),
        note: a.note,
        createdBy: a.createdBy,
        createdAt: a.createdAt.toISOString()
      })),
      meta: { pagination: buildPaginationMeta(query.page, query.limit, totalItems) }
    };
  }

  async createAdjustment(space: SpaceContext, actor: AuthUser, body: CreateAdjustmentBody) {
    assertDateInOpenWibMonth(body.occurredDate);

    const db = await this.dbProvider();
    let notificationToPush: PersistedSpaceNotification | null = null;

    const result = await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      await this.spaceGuard.assertMonthNotSealed(tx, space.spaceId, body.occurredDate.slice(0, 7));

      const locked = await this.repo.lockWalletsInOrder(tx, space.spaceId, [body.walletId]);
      const wallet = locked[0];
      if (!wallet) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Wallet not found');
      }
      if (wallet.status === 'archived') {
        throw new AppError(ErrorCodes.WALLET_ARCHIVED, 422, 'Archived wallet cannot be reconciled');
      }
      if (wallet.status === 'blocked') {
        throw new AppError(ErrorCodes.WALLET_BLOCKED, 422, 'Blocked wallet cannot be reconciled');
      }

      const previousBalance = wallet.balance;
      await this.repo.updateWalletBalance(tx, wallet.id, body.targetBalance);

      const adj = await this.repo.insertAdjustment(tx, {
        spaceId: space.spaceId,
        walletId: wallet.id,
        previousBalance,
        targetBalance: body.targetBalance,
        occurredDate: body.occurredDate,
        occurredAt: new Date(),
        note: body.note,
        createdBy: actor.id
      });

      if (wallet.type === 'rdn') {
        notificationToPush = await insertSpaceNotificationInTx(tx, {
          spaceId: space.spaceId,
          eventType: 'rdn_balance_reconciled',
          priority: 'high',
          title: 'RDN Wallet Balance Reconciled',
          message: `RDN wallet ${wallet.name} balance reconciled to Rp ${body.targetBalance.toLocaleString('en-US')}.`,
          relatedEntityType: 'wallet_balance_adjustment',
          relatedEntityId: adj.id
        });
      }

      return {
        id: adj.id,
        walletId: adj.walletId,
        previousBalance: Number(adj.previousBalance),
        targetBalance: Number(adj.targetBalance),
        deltaAmount: Number(adj.deltaAmount),
        occurredDate: adj.occurredDate,
        occurredAt: adj.occurredAt.toISOString(),
        note: adj.note,
        createdBy: adj.createdBy,
        createdAt: adj.createdAt.toISOString()
      };
    });

    await dispatchFcmBestEffort(db, notificationToPush);
    return result;
  }
}
