import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import { addDecimal8, formatDecimal8, parseDecimal8 } from '../../shared/money/decimal';
import {
  assertSafeIdrSum,
  computeAssetSaleCostReduction,
  hasValidDanaSisaNote,
  shouldTriggerBudgetWarning
} from '../../shared/money/idr';
import {
  dispatchFcmBestEffort,
  insertBudgetWarningNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { assertDateInOpenWibMonth } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { BudgetingRepository } from '../budgeting/repository';
import { LockedWalletRow, WalletsRepository } from '../wallets/repository';
import { AssetsRepository } from './repository';
import { CreateAssetTradeBody, ListAssetHoldingsQuery, ListAssetTradesQuery } from './schema';

export interface AssetHoldingDto {
  id: string;
  rdnWalletId: string;
  assetType: string;
  symbol: string;
  name: string;
  quantity: string;
  totalCostBasis: number;
  averageUnitCost: number;
}

export interface AssetTradeDto {
  id: string;
  holdingId: string;
  rdnWalletId: string;
  side: 'buy' | 'sell';
  expenseCategoryId: string | null;
  quantityDelta: string;
  totalAmount: number;
  costBasisRemoved: number | null;
  occurredDate: string;
  occurredAt: string;
  yearMonth: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
}

function computeAverageUnitCost(quantityStr: string, totalCostBasis: number): number {
  const scaledQty = parseDecimal8(quantityStr);
  if (scaledQty <= 0n || totalCostBasis <= 0) {
    return 0;
  }
  const unitBig = (BigInt(totalCostBasis) * 100_000_000n) / scaledQty;
  const maxSafe = BigInt(Number.MAX_SAFE_INTEGER);
  return unitBig > maxSafe ? Number.MAX_SAFE_INTEGER : Number(unitBig);
}

function toHoldingDto(row: {
  id: string;
  rdnWalletId: string;
  assetType: string;
  symbol: string;
  name: string;
  quantity: string;
  totalCostBasis: number;
}): AssetHoldingDto {
  const quantity = formatDecimal8(parseDecimal8(String(row.quantity)));
  const totalCostBasis = Number(row.totalCostBasis);
  return {
    id: row.id,
    rdnWalletId: row.rdnWalletId,
    assetType: row.assetType,
    symbol: row.symbol,
    name: row.name,
    quantity,
    totalCostBasis,
    averageUnitCost: computeAverageUnitCost(quantity, totalCostBasis)
  };
}

function toTradeDto(row: {
  id: string;
  holdingId: string;
  rdnWalletId: string;
  side: string;
  expenseCategoryId: string | null;
  quantityDelta: string;
  totalAmount: number;
  costBasisRemoved: number | null;
  occurredDate: string;
  occurredAt: Date;
  yearMonth: string;
  note: string | null;
  createdBy: string;
  createdAt: Date;
}): AssetTradeDto {
  return {
    id: row.id,
    holdingId: row.holdingId,
    rdnWalletId: row.rdnWalletId,
    side: row.side as 'buy' | 'sell',
    expenseCategoryId: row.expenseCategoryId,
    quantityDelta: formatDecimal8(parseDecimal8(String(row.quantityDelta))),
    totalAmount: Number(row.totalAmount),
    costBasisRemoved: row.costBasisRemoved !== null ? Number(row.costBasisRemoved) : null,
    occurredDate: row.occurredDate,
    occurredAt: row.occurredAt.toISOString(),
    yearMonth: row.yearMonth,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString()
  };
}

function assertActiveRdnWallet(wallet: LockedWalletRow | undefined): asserts wallet is LockedWalletRow {
  if (!wallet) {
    throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'RDN wallet not found');
  }
  if (wallet.status === 'archived') {
    throw new AppError(ErrorCodes.WALLET_ARCHIVED, 422, 'RDN wallet is archived');
  }
  if (wallet.status === 'blocked') {
    throw new AppError(ErrorCodes.WALLET_BLOCKED, 422, 'RDN wallet is blocked');
  }
  if (wallet.type !== 'rdn') {
    throw new AppError(ErrorCodes.RDN_WALLET_RESTRICTED, 422, 'Asset trades require an active RDN wallet');
  }
}

export class AssetsService {
  constructor(
    private readonly repo: AssetsRepository = new AssetsRepository(),
    private readonly walletsRepo: WalletsRepository = new WalletsRepository(),
    private readonly budgetingRepo: BudgetingRepository = new BudgetingRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async listHoldings(spaceContext: SpaceContext, query: ListAssetHoldingsQuery): Promise<AssetHoldingDto[]> {
    const db = await this.dbProvider();
    const rows = await this.repo.listHoldings(db, spaceContext.spaceId, query);
    return rows.map(toHoldingDto);
  }

  async listTrades(
    spaceContext: SpaceContext,
    query: ListAssetTradesQuery
  ): Promise<{ items: AssetTradeDto[]; meta: { pagination: PaginationMeta } }> {
    const db = await this.dbProvider();
    const { items, totalItems } = await this.repo.listTradesPaginated(db, spaceContext.spaceId, query);
    return {
      items: items.map(toTradeDto),
      meta: {
        pagination: buildPaginationMeta(query.page, query.limit, totalItems)
      }
    };
  }

  async createTrade(
    spaceContext: SpaceContext,
    actor: AuthUser,
    body: CreateAssetTradeBody
  ): Promise<{ trade: AssetTradeDto; holding: AssetHoldingDto }> {
    const now = new Date();
    assertDateInOpenWibMonth(body.occurredDate, now);
    const scaledQty = parseDecimal8(body.quantity);
    if (scaledQty <= 0n) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Trade quantity must be greater than zero');
    }
    const normalizedQty = formatDecimal8(scaledQty);

    const db = await this.dbProvider();
    const yearMonth = body.occurredDate.slice(0, 7);
    let pendingNotification: PersistedSpaceNotification | null = null;

    const result = await db.transaction(async (tx) => {
      // Canonical lock 1: shared_spaces
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      await this.spaceGuard.assertMonthNotSealed(tx, spaceContext.spaceId, yearMonth);

      if (body.side === 'buy') {
        const [category] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
          body.expenseCategoryId
        ]);
        if (!category) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Expense category not found');
        }
        if (category.status === 'archived') {
          throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Expense category is archived');
        }
        if (category.type !== 'expense') {
          throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 400, 'Asset purchases require an expense category');
        }
        if (category.isSystem && !hasValidDanaSisaNote(body.note)) {
          throw new AppError(
            ErrorCodes.DANA_SISA_NOTE_REQUIRED,
            400,
            'Purchasing assets from "Dana Sisa" requires a note with at least 3 non-whitespace characters'
          );
        }

        // Canonical lock 2: wallets (id ASC)
        const [wallet] = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [body.rdnWalletId]);
        assertActiveRdnWallet(wallet);

        if (wallet.balance < body.totalAmount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient RDN wallet balance', {
            walletId: wallet.id,
            available: wallet.balance,
            required: body.totalAmount
          });
        }

        // Canonical lock 3: monthly_category_budgets (category_id ASC)
        const [budget] = await this.budgetingRepo.ensureAndLockMonthlyBudgets(tx, spaceContext.spaceId, yearMonth, [
          category.id
        ]);
        if (budget.remaining_balance < body.totalAmount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget');
        }

        // Canonical lock 4: asset_holdings
        const holding = await this.repo.ensureAndLockHoldingForBuy(tx, {
          spaceId: spaceContext.spaceId,
          rdnWalletId: wallet.id,
          assetType: body.assetType,
          symbol: body.symbol,
          name: body.name
        });

        const existingQtyScaled = parseDecimal8(String(holding.quantity));
        const nextQty = addDecimal8(String(holding.quantity), normalizedQty);
        const nextCostBasis = assertSafeIdrSum(holding.total_cost_basis, body.totalAmount, 'totalCostBasis');

        await this.walletsRepo.updateWalletBalance(tx, wallet.id, wallet.balance - body.totalAmount, now);

        const newSpent = assertSafeIdrSum(budget.spent_amount, body.totalAmount, 'spentAmount');
        const newRemaining = budget.remaining_balance - body.totalAmount;
        const warn =
          !category.isSystem && shouldTriggerBudgetWarning(budget.allocated_amount, newSpent, budget.warning_notified);

        await this.budgetingRepo.updateMonthlyBudgetRow(
          tx,
          spaceContext.spaceId,
          budget.id,
          {
            allocatedAmount: budget.allocated_amount,
            spentAmount: newSpent,
            remainingBalance: newRemaining,
            warningNotified: budget.warning_notified || warn
          },
          now
        );

        const updatedHolding = await this.repo.updateHoldingState(tx, spaceContext.spaceId, holding.id, {
          quantity: nextQty,
          totalCostBasis: nextCostBasis,
          ...(existingQtyScaled === 0n ? { name: body.name } : {}),
          updatedAt: now
        });

        const createdTrade = await this.repo.insertTrade(tx, {
          spaceId: spaceContext.spaceId,
          holdingId: holding.id,
          rdnWalletId: wallet.id,
          side: 'buy',
          expenseCategoryId: category.id,
          quantityDelta: normalizedQty,
          totalAmount: body.totalAmount,
          costBasisRemoved: null,
          occurredDate: body.occurredDate,
          occurredAt: now,
          yearMonth,
          note: body.note ?? null,
          createdBy: actor.id
        });

        if (warn) {
          pendingNotification = await insertBudgetWarningNotificationInTx(tx, {
            spaceId: spaceContext.spaceId,
            categoryId: category.id,
            categoryName: category.name,
            yearMonth,
            spentAmount: newSpent,
            allocatedAmount: budget.allocated_amount
          });
        }

        return {
          trade: toTradeDto(createdTrade),
          holding: toHoldingDto(updatedHolding)
        };
      }

      // Sell path: read immutable holding metadata -> lock wallets (id ASC) -> lock holding
      const holdingPreview = await this.repo.findHoldingByIdInSpace(tx, spaceContext.spaceId, body.holdingId);
      if (!holdingPreview) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Asset holding not found');
      }

      const [wallet] = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [
        holdingPreview.rdnWalletId
      ]);
      assertActiveRdnWallet(wallet);

      const holding = await this.repo.lockHoldingByIdInSpace(tx, spaceContext.spaceId, body.holdingId);
      if (!holding) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Asset holding not found');
      }

      const reduction = computeAssetSaleCostReduction(
        String(holding.quantity),
        holding.total_cost_basis,
        normalizedQty
      );

      await this.walletsRepo.updateWalletBalance(
        tx,
        wallet.id,
        assertSafeIdrSum(wallet.balance, body.totalAmount, 'walletBalance'),
        now
      );

      const updatedHolding = await this.repo.updateHoldingState(tx, spaceContext.spaceId, holding.id, {
        quantity: reduction.remainingQty,
        totalCostBasis: reduction.remainingCostBasis,
        updatedAt: now
      });

      const createdTrade = await this.repo.insertTrade(tx, {
        spaceId: spaceContext.spaceId,
        holdingId: holding.id,
        rdnWalletId: wallet.id,
        side: 'sell',
        expenseCategoryId: null,
        quantityDelta: normalizedQty,
        totalAmount: body.totalAmount,
        costBasisRemoved: reduction.costRemoved,
        occurredDate: body.occurredDate,
        occurredAt: now,
        yearMonth,
        note: body.note ?? null,
        createdBy: actor.id
      });

      return {
        trade: toTradeDto(createdTrade),
        holding: toHoldingDto(updatedHolding)
      };
    });

    await dispatchFcmBestEffort(db, pendingNotification);
    return result;
  }
}
