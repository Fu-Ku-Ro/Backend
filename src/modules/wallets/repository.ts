import { and, asc, count, desc, eq, gte, lte, ne, or, sql } from 'drizzle-orm';
import { PlanTier } from '../../config/tiers';
import {
  assetHoldings,
  DbExecutor,
  planTierConfigs,
  walletBalanceAdjustments,
  wallets,
  walletTransfers
} from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export type LockedWalletRow = {
  id: string;
  space_id: string;
  name: string;
  type: 'cash' | 'bank' | 'ewallet' | 'rdn';
  is_default: boolean;
  balance: number;
  status: 'active' | 'blocked' | 'archived';
};

/**
 * Canonical guard ensuring a wallet row is active and non-RDN.
 */
export function assertOperationalWallet(
  wallet: { status: string; type: string } | undefined | null,
  rdnMessage = 'RDN wallets cannot be used for this operation'
): asserts wallet is LockedWalletRow {
  if (!wallet) {
    throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Wallet not found');
  }
  if (wallet.status === 'archived') {
    throw new AppError(ErrorCodes.WALLET_ARCHIVED, 422, 'Wallet is archived');
  }
  if (wallet.status === 'blocked') {
    throw new AppError(ErrorCodes.WALLET_BLOCKED, 422, 'Wallet is blocked');
  }
  if (wallet.type === 'rdn') {
    throw new AppError(ErrorCodes.RDN_WALLET_RESTRICTED, 422, rdnMessage);
  }
}

export class WalletsRepository {
  async lockSpaceRow(tx: DbExecutor, spaceId: string): Promise<void> {
    await tx.execute(sql`SELECT id FROM shared_spaces WHERE id = ${spaceId} FOR UPDATE`);
  }

  async findTierConfig(db: DbExecutor, tierName: PlanTier) {
    const [row] = await db.select().from(planTierConfigs).where(eq(planTierConfigs.tierName, tierName)).limit(1);
    return row ?? null;
  }

  async listBySpace(db: DbExecutor, spaceId: string, includeArchived: boolean) {
    const conditions = [eq(wallets.spaceId, spaceId)];
    if (!includeArchived) {
      conditions.push(ne(wallets.status, 'archived'));
    }
    return db
      .select()
      .from(wallets)
      .where(and(...conditions))
      .orderBy(desc(wallets.isDefault), asc(wallets.createdAt), asc(wallets.id));
  }

  async findByIdInSpace(db: DbExecutor, spaceId: string, walletId: string) {
    const [row] = await db
      .select()
      .from(wallets)
      .where(and(eq(wallets.id, walletId), eq(wallets.spaceId, spaceId)))
      .limit(1);
    return row ?? null;
  }

  async lockWalletsInOrder(tx: DbExecutor, spaceId: string, walletIds: string[]): Promise<LockedWalletRow[]> {
    const uniqueSorted = [...new Set(walletIds)].sort();
    if (uniqueSorted.length === 0) return [];
    const idLiterals = sql.join(
      uniqueSorted.map((id) => sql`${id}::uuid`),
      sql`, `
    );
    const rows = await tx.execute<LockedWalletRow>(
      sql`SELECT id, space_id, name, type, is_default, balance, status
          FROM wallets
          WHERE space_id = ${spaceId} AND id IN (${idLiterals})
          ORDER BY id ASC
          FOR UPDATE`
    );
    return rows.map((row) => ({
      ...row,
      balance: Number(row.balance)
    }));
  }

  async createWallet(
    tx: DbExecutor,
    input: { spaceId: string; name: string; type: 'cash' | 'bank' | 'ewallet' | 'rdn'; description: string | null }
  ) {
    const [created] = await tx
      .insert(wallets)
      .values({
        spaceId: input.spaceId,
        name: input.name,
        type: input.type,
        description: input.description,
        isDefault: false,
        balance: 0,
        status: 'active'
      })
      .returning();
    return created;
  }

  async updateWallet(
    db: DbExecutor,
    spaceId: string,
    walletId: string,
    patch: Partial<{ name: string; description: string | null }>
  ) {
    const [updated] = await db
      .update(wallets)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(wallets.id, walletId), eq(wallets.spaceId, spaceId)))
      .returning();
    return updated;
  }

  async hasActiveAssetHoldings(tx: DbExecutor, spaceId: string, walletId: string): Promise<boolean> {
    const rows = await tx.execute<{ id: string }>(
      sql`SELECT id FROM ${assetHoldings}
          WHERE space_id = ${spaceId} AND rdn_wallet_id = ${walletId} AND quantity > 0
          LIMIT 1`
    );
    return rows.length > 0;
  }

  async archiveWallet(tx: DbExecutor, spaceId: string, walletId: string): Promise<void> {
    await tx
      .update(wallets)
      .set({ status: 'archived', archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(wallets.id, walletId), eq(wallets.spaceId, spaceId)));
  }

  async updateWalletStatus(tx: DbExecutor, walletId: string, status: 'active' | 'blocked' | 'archived'): Promise<void> {
    await tx.update(wallets).set({ status, updatedAt: new Date() }).where(eq(wallets.id, walletId));
  }

  async updateWalletBalance(
    tx: DbExecutor,
    walletId: string,
    newBalance: number,
    now: Date = new Date()
  ): Promise<void> {
    await tx.update(wallets).set({ balance: newBalance, updatedAt: now }).where(eq(wallets.id, walletId));
  }

  async insertTransfer(
    tx: DbExecutor,
    input: {
      spaceId: string;
      sourceWalletId: string;
      destWalletId: string;
      amount: number;
      occurredDate: string;
      occurredAt: Date;
      rdnConfirmed: boolean;
      note: string | null;
      createdBy: string;
    }
  ) {
    const [created] = await tx.insert(walletTransfers).values(input).returning();
    return created;
  }

  async listTransfers(
    db: DbExecutor,
    spaceId: string,
    filters: { page: number; limit: number; walletId?: string; fromDate?: string; toDate?: string }
  ) {
    const conditions = [eq(walletTransfers.spaceId, spaceId)];
    if (filters.walletId) {
      conditions.push(
        or(eq(walletTransfers.sourceWalletId, filters.walletId), eq(walletTransfers.destWalletId, filters.walletId))!
      );
    }
    if (filters.fromDate) {
      conditions.push(gte(walletTransfers.occurredDate, filters.fromDate));
    }
    if (filters.toDate) {
      conditions.push(lte(walletTransfers.occurredDate, filters.toDate));
    }

    const whereExpr = and(...conditions);
    const [{ total }] = await db.select({ total: count() }).from(walletTransfers).where(whereExpr);
    const items = await db
      .select()
      .from(walletTransfers)
      .where(whereExpr)
      .orderBy(desc(walletTransfers.occurredDate), desc(walletTransfers.createdAt), desc(walletTransfers.id))
      .limit(filters.limit)
      .offset((filters.page - 1) * filters.limit);

    return { items, totalItems: Number(total) };
  }

  async insertAdjustment(
    tx: DbExecutor,
    input: {
      spaceId: string;
      walletId: string;
      previousBalance: number;
      targetBalance: number;
      occurredDate: string;
      occurredAt: Date;
      note: string | null;
      createdBy: string;
    }
  ) {
    const [created] = await tx.insert(walletBalanceAdjustments).values(input).returning();
    return created;
  }

  async listAdjustments(
    db: DbExecutor,
    spaceId: string,
    filters: { page: number; limit: number; walletId?: string; fromDate?: string; toDate?: string }
  ) {
    const conditions = [eq(walletBalanceAdjustments.spaceId, spaceId)];
    if (filters.walletId) {
      conditions.push(eq(walletBalanceAdjustments.walletId, filters.walletId));
    }
    if (filters.fromDate) {
      conditions.push(gte(walletBalanceAdjustments.occurredDate, filters.fromDate));
    }
    if (filters.toDate) {
      conditions.push(lte(walletBalanceAdjustments.occurredDate, filters.toDate));
    }

    const whereExpr = and(...conditions);
    const [{ total }] = await db.select({ total: count() }).from(walletBalanceAdjustments).where(whereExpr);
    const items = await db
      .select()
      .from(walletBalanceAdjustments)
      .where(whereExpr)
      .orderBy(
        desc(walletBalanceAdjustments.occurredDate),
        desc(walletBalanceAdjustments.createdAt),
        desc(walletBalanceAdjustments.id)
      )
      .limit(filters.limit)
      .offset((filters.page - 1) * filters.limit);

    return { items, totalItems: Number(total) };
  }
}
