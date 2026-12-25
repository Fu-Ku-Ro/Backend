import { and, asc, count, desc, eq, gt, sql } from 'drizzle-orm';
import { assetHoldings, assetTrades, DbExecutor } from '../../db';
import { ListAssetHoldingsQuery, ListAssetTradesQuery } from './schema';

export type LockedAssetHoldingRow = {
  id: string;
  space_id: string;
  rdn_wallet_id: string;
  asset_type: string;
  symbol: string;
  name: string;
  quantity: string;
  total_cost_basis: number;
};

export class AssetsRepository {
  async listHoldings(db: DbExecutor, spaceId: string, query: ListAssetHoldingsQuery) {
    const conditions = [eq(assetHoldings.spaceId, spaceId)];
    if (query.rdnWalletId) conditions.push(eq(assetHoldings.rdnWalletId, query.rdnWalletId));
    if (query.assetType) conditions.push(eq(assetHoldings.assetType, query.assetType));
    if (!query.includeZero) conditions.push(gt(assetHoldings.quantity, '0'));

    return db
      .select()
      .from(assetHoldings)
      .where(and(...conditions))
      .orderBy(asc(assetHoldings.assetType), asc(assetHoldings.symbol), asc(assetHoldings.id));
  }

  async findHoldingByIdInSpace(db: DbExecutor, spaceId: string, holdingId: string) {
    const [row] = await db
      .select()
      .from(assetHoldings)
      .where(and(eq(assetHoldings.id, holdingId), eq(assetHoldings.spaceId, spaceId)))
      .limit(1);
    return row ?? null;
  }

  async ensureAndLockHoldingForBuy(
    tx: DbExecutor,
    input: {
      spaceId: string;
      rdnWalletId: string;
      assetType: string;
      symbol: string;
      name: string;
    }
  ): Promise<LockedAssetHoldingRow> {
    const upperSymbol = input.symbol.trim().toUpperCase();

    await tx
      .insert(assetHoldings)
      .values({
        spaceId: input.spaceId,
        rdnWalletId: input.rdnWalletId,
        assetType: input.assetType,
        symbol: upperSymbol,
        name: input.name.trim(),
        quantity: '0.00000000',
        totalCostBasis: 0
      })
      .onConflictDoNothing();

    const rows = await tx.execute<LockedAssetHoldingRow>(
      sql`SELECT id, space_id, rdn_wallet_id, asset_type, symbol, name, quantity, total_cost_basis
          FROM asset_holdings
          WHERE rdn_wallet_id = ${input.rdnWalletId}
            AND asset_type = ${input.assetType}
            AND upper(symbol) = ${upperSymbol}
          FOR UPDATE`
    );

    const row = rows[0];
    return {
      ...row,
      total_cost_basis: Number(row.total_cost_basis)
    };
  }

  async lockHoldingByIdInSpace(
    tx: DbExecutor,
    spaceId: string,
    holdingId: string
  ): Promise<LockedAssetHoldingRow | null> {
    const rows = await tx.execute<LockedAssetHoldingRow>(
      sql`SELECT id, space_id, rdn_wallet_id, asset_type, symbol, name, quantity, total_cost_basis
          FROM asset_holdings
          WHERE id = ${holdingId} AND space_id = ${spaceId}
          FOR UPDATE`
    );

    const row = rows[0];
    if (!row) return null;
    return {
      ...row,
      total_cost_basis: Number(row.total_cost_basis)
    };
  }

  async updateHoldingState(
    tx: DbExecutor,
    spaceId: string,
    holdingId: string,
    values: { quantity: string; totalCostBasis: number; name?: string; updatedAt: Date }
  ) {
    const [updated] = await tx
      .update(assetHoldings)
      .set({
        quantity: values.quantity,
        totalCostBasis: values.totalCostBasis,
        ...(values.name !== undefined ? { name: values.name } : {}),
        updatedAt: values.updatedAt
      })
      .where(and(eq(assetHoldings.id, holdingId), eq(assetHoldings.spaceId, spaceId)))
      .returning();
    return updated;
  }

  async listTradesPaginated(db: DbExecutor, spaceId: string, query: ListAssetTradesQuery) {
    const conditions = [eq(assetTrades.spaceId, spaceId)];
    if (query.holdingId) conditions.push(eq(assetTrades.holdingId, query.holdingId));
    if (query.rdnWalletId) conditions.push(eq(assetTrades.rdnWalletId, query.rdnWalletId));
    if (query.side) conditions.push(eq(assetTrades.side, query.side));
    if (query.yearMonth) conditions.push(eq(assetTrades.yearMonth, query.yearMonth));

    const whereClause = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [rows, totalRows] = await Promise.all([
      db
        .select()
        .from(assetTrades)
        .where(whereClause)
        .orderBy(desc(assetTrades.occurredDate), desc(assetTrades.createdAt), desc(assetTrades.id))
        .limit(query.limit)
        .offset(offset),
      db.select({ total: count() }).from(assetTrades).where(whereClause)
    ]);

    return {
      items: rows,
      totalItems: Number(totalRows[0]?.total ?? 0)
    };
  }

  async insertTrade(tx: DbExecutor, values: typeof assetTrades.$inferInsert) {
    const [created] = await tx.insert(assetTrades).values(values).returning();
    return created;
  }
}
