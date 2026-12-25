import { getDb } from '../../config/db';
import { AppDb, DbExecutor } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolation } from '../../shared/errors/pgErrors';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import { assertSafeIdrSum, hasValidDanaSisaNote, shouldTriggerBudgetWarning } from '../../shared/money/idr';
import {
  dispatchFcmBestEffort,
  insertBudgetWarningNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { assertDateInOpenWibMonth, toWibYearMonth } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { BudgetingRepository, LockedMonthlyBudgetRow } from '../budgeting/repository';
import { assertOperationalWallet, WalletsRepository } from '../wallets/repository';
import { TransactionsRepository } from './repository';
import { CreateTransactionBody, ListTransactionsQuery, UpdateTransactionBody } from './schema';

export interface TransactionAllocationDto {
  categoryId: string;
  categoryName?: string;
  allocationKind: string;
  amount: number;
}

export interface TransactionDto {
  id: string;
  type: 'income' | 'expense';
  walletId: string;
  categoryId: string;
  amount: number;
  occurredDate: string;
  occurredAt: string;
  yearMonth: string;
  note: string | null;
  source: 'manual' | 'ocr' | 'recurring' | 'ai_chat';
  ocrSubmissionKey: string | null;
  recurringScheduleId: string | null;
  createdBy: string;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  allocations?: TransactionAllocationDto[];
  walletBalance?: number;
  categoryRemainingBalance?: number;
}

export function toTransactionDto(
  row: {
    id: string;
    type: string;
    walletId: string;
    categoryId: string;
    amount: number;
    occurredDate: string;
    occurredAt: Date;
    yearMonth: string;
    note: string | null;
    source: string;
    ocrSubmissionKey: string | null;
    recurringScheduleId: string | null;
    createdBy: string;
    updatedBy: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  extra?: {
    allocations?: TransactionAllocationDto[];
    walletBalance?: number;
    categoryRemainingBalance?: number;
  }
): TransactionDto {
  return {
    id: row.id,
    type: row.type as 'income' | 'expense',
    walletId: row.walletId,
    categoryId: row.categoryId,
    amount: Number(row.amount),
    occurredDate: row.occurredDate,
    occurredAt: row.occurredAt.toISOString(),
    yearMonth: row.yearMonth,
    note: row.note,
    source: row.source as TransactionDto['source'],
    ocrSubmissionKey: row.ocrSubmissionKey,
    recurringScheduleId: row.recurringScheduleId,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(extra?.allocations !== undefined ? { allocations: extra.allocations } : {}),
    ...(extra?.walletBalance !== undefined ? { walletBalance: extra.walletBalance } : {}),
    ...(extra?.categoryRemainingBalance !== undefined
      ? { categoryRemainingBalance: extra.categoryRemainingBalance }
      : {})
  };
}

function validateUniqueAllocations(amount: number, allocations: Array<{ categoryId: string; amount: number }>): void {
  const seen = new Set<string>();
  let total = 0;
  for (const item of allocations) {
    if (seen.has(item.categoryId)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Duplicate categoryId in income allocations');
    }
    seen.add(item.categoryId);
    total = assertSafeIdrSum(total, item.amount, 'allocations');
  }
  if (total !== amount) {
    throw new AppError(
      ErrorCodes.ALLOCATION_SUM_MISMATCH,
      400,
      'Income allocations sum must equal transaction amount',
      {
        expectedAmount: amount,
        allocatedSum: total
      }
    );
  }
}

export class TransactionsService {
  constructor(
    private readonly repo: TransactionsRepository = new TransactionsRepository(),
    private readonly budgetingRepo: BudgetingRepository = new BudgetingRepository(),
    private readonly walletsRepo: WalletsRepository = new WalletsRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async listTransactions(
    spaceContext: SpaceContext,
    query: ListTransactionsQuery
  ): Promise<{ items: TransactionDto[]; meta: { pagination: PaginationMeta } }> {
    const db = await this.dbProvider();
    const { items, totalItems } = await this.repo.listPaginated(db, spaceContext.spaceId, query);
    return {
      items: items.map((row) => toTransactionDto(row)),
      meta: {
        pagination: buildPaginationMeta(query.page, query.limit, totalItems)
      }
    };
  }

  async getTransactionById(spaceContext: SpaceContext, transactionId: string): Promise<TransactionDto> {
    const db = await this.dbProvider();
    const row = await this.repo.findByIdInSpace(db, spaceContext.spaceId, transactionId);
    if (!row) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Transaction not found');
    }

    const allocations = row.type === 'income' ? await this.repo.listAllocationsByTransactionId(db, row.id) : undefined;

    return toTransactionDto(
      row,
      allocations
        ? {
            allocations: allocations.map((a) => ({
              categoryId: a.categoryId,
              categoryName: a.categoryName,
              allocationKind: a.allocationKind,
              amount: Number(a.amount)
            }))
          }
        : undefined
    );
  }

  async createTransaction(
    spaceContext: SpaceContext,
    actor: AuthUser,
    body: CreateTransactionBody,
    sourceOverride?: 'manual' | 'ocr' | 'ai_chat',
    onBeforeCommit?: (tx: DbExecutor, transactionId: string) => Promise<void>
  ): Promise<TransactionDto> {
    const now = new Date();
    assertDateInOpenWibMonth(body.occurredDate, now);

    if (body.type === 'income') {
      if (spaceContext.role !== 'owner') {
        throw new AppError(ErrorCodes.OWNER_ROLE_REQUIRED, 403, 'Only space Owner can record manual income');
      }
      validateUniqueAllocations(body.amount, body.allocations ?? []);
    }

    const db = await this.dbProvider();
    const yearMonth = body.occurredDate.slice(0, 7);
    let pendingNotification: PersistedSpaceNotification | null = null;

    let result: TransactionDto;
    try {
      result = await db.transaction(async (tx) => {
        await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
        const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
          requireActive: true,
          requireOwner: body.type === 'income'
        });
        await this.spaceGuard.assertMonthNotSealed(tx, spaceContext.spaceId, yearMonth);

        if (body.source === 'ocr' && body.ocrSubmissionKey) {
          const existingOcr = await this.repo.findByOcrKey(tx, spaceContext.spaceId, body.ocrSubmissionKey);
          if (existingOcr) {
            throw new AppError(ErrorCodes.DUPLICATE_OCR_SUBMISSION, 409, 'OCR submission key already processed', {
              existingTransactionId: existingOcr.id
            });
          }
        }

        const requestedCatIds =
          body.type === 'income'
            ? [body.categoryId, ...(body.allocations ?? []).map((a) => a.categoryId)]
            : [body.categoryId];

        const foundCategories = await this.budgetingRepo.findCategoriesByIdsInSpace(
          tx,
          spaceContext.spaceId,
          requestedCatIds
        );
        const categoryById = new Map(foundCategories.map((c) => [c.id, c]));

        const mainCategory = categoryById.get(body.categoryId);
        if (!mainCategory) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
        }
        if (mainCategory.status === 'archived') {
          throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Category is archived');
        }
        if (mainCategory.type !== body.type) {
          throw new AppError(
            ErrorCodes.CATEGORY_TYPE_MISMATCH,
            400,
            `Category "${mainCategory.name}" does not match transaction type ${body.type}`
          );
        }

        if (body.type === 'expense') {
          if (liveSpace.role === 'member') {
            const permitted = await this.repo.hasMemberCategoryPermission(
              tx,
              spaceContext.spaceId,
              actor.id,
              mainCategory.id
            );
            if (!permitted) {
              throw new AppError(
                ErrorCodes.CATEGORY_PERMISSION_DENIED,
                403,
                'You do not have permission to spend from this category'
              );
            }
          }
          if (mainCategory.isSystem && !hasValidDanaSisaNote(body.note)) {
            throw new AppError(
              ErrorCodes.DANA_SISA_NOTE_REQUIRED,
              400,
              '"Dana Sisa" expenses require a descriptive note with at least 3 non-whitespace characters'
            );
          }
        } else {
          for (const alloc of body.allocations ?? []) {
            const allocCat = categoryById.get(alloc.categoryId);
            if (!allocCat) {
              throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Allocation target category not found');
            }
            if (allocCat.status === 'archived') {
              throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, `Category "${allocCat.name}" is archived`);
            }
            if (allocCat.type !== 'expense') {
              throw new AppError(
                ErrorCodes.CATEGORY_TYPE_MISMATCH,
                400,
                'Income allocations must target expense categories'
              );
            }
          }
        }

        const lockedWallets = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [body.walletId]);
        const wallet = lockedWallets[0];
        assertOperationalWallet(wallet, 'RDN wallets cannot be used for regular transactions');

        if (body.type === 'expense' && wallet.balance < body.amount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance', {
            walletId: wallet.id,
            available: wallet.balance,
            required: body.amount
          });
        }

        const budgetCategoryIds =
          body.type === 'income' ? (body.allocations ?? []).map((a) => a.categoryId) : [mainCategory.id];
        const lockedBudgets = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
          tx,
          spaceContext.spaceId,
          yearMonth,
          budgetCategoryIds
        );
        const budgetByCatId = new Map(lockedBudgets.map((b) => [b.category_id, b]));

        if (body.type === 'expense') {
          const targetBudget = budgetByCatId.get(mainCategory.id)!;
          if (targetBudget.remaining_balance < body.amount) {
            throw new AppError(
              ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET,
              422,
              'Insufficient monthly budget in target category',
              {
                remainingBalance: targetBudget.remaining_balance,
                requestedAmount: body.amount
              }
            );
          }

          const newWalletBalance = wallet.balance - body.amount;
          const newSpent = assertSafeIdrSum(targetBudget.spent_amount, body.amount, 'spentAmount');
          const newRemaining = targetBudget.remaining_balance - body.amount;
          const warn =
            !mainCategory.isSystem &&
            shouldTriggerBudgetWarning(targetBudget.allocated_amount, newSpent, targetBudget.warning_notified);

          await this.walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBalance, now);
          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
            spaceContext.spaceId,
            targetBudget.id,
            {
              allocatedAmount: targetBudget.allocated_amount,
              spentAmount: newSpent,
              remainingBalance: newRemaining,
              warningNotified: targetBudget.warning_notified || warn
            },
            now
          );

          const created = await this.repo.insertTransaction(tx, {
            spaceId: spaceContext.spaceId,
            type: 'expense',
            walletId: wallet.id,
            categoryId: mainCategory.id,
            amount: body.amount,
            occurredDate: body.occurredDate,
            occurredAt: now,
            yearMonth,
            note: body.note ?? null,
            source: sourceOverride ?? body.source,
            ocrSubmissionKey: (sourceOverride ?? body.source) === 'ocr' ? (body.ocrSubmissionKey ?? null) : null,
            recurringScheduleId: null,
            createdBy: actor.id,
            updatedBy: null
          });

          if (warn) {
            pendingNotification = await insertBudgetWarningNotificationInTx(tx, {
              spaceId: spaceContext.spaceId,
              categoryId: mainCategory.id,
              categoryName: mainCategory.name,
              yearMonth,
              spentAmount: newSpent,
              allocatedAmount: targetBudget.allocated_amount
            });
          }

          if (onBeforeCommit) {
            await onBeforeCommit(tx, created.id);
          }

          return toTransactionDto(created, {
            walletBalance: newWalletBalance,
            categoryRemainingBalance: newRemaining
          });
        }

        // Manual Income path
        const newWalletBalance = assertSafeIdrSum(wallet.balance, body.amount, 'walletBalance');
        await this.walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBalance, now);

        const created = await this.repo.insertTransaction(tx, {
          spaceId: spaceContext.spaceId,
          type: 'income',
          walletId: wallet.id,
          categoryId: mainCategory.id,
          amount: body.amount,
          occurredDate: body.occurredDate,
          occurredAt: now,
          yearMonth,
          note: body.note ?? null,
          source: 'manual',
          ocrSubmissionKey: null,
          recurringScheduleId: null,
          createdBy: actor.id,
          updatedBy: null
        });

        const allocations = body.allocations ?? [];
        await this.repo.insertAllocations(
          tx,
          allocations.map((a) => ({
            spaceId: spaceContext.spaceId,
            transactionId: created.id,
            categoryId: a.categoryId,
            allocationKind: 'manual',
            amount: a.amount
          }))
        );

        for (const alloc of allocations) {
          const targetBudget = budgetByCatId.get(alloc.categoryId)!;
          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
            spaceContext.spaceId,
            targetBudget.id,
            {
              allocatedAmount: assertSafeIdrSum(targetBudget.allocated_amount, alloc.amount, 'allocatedAmount'),
              spentAmount: targetBudget.spent_amount,
              remainingBalance: assertSafeIdrSum(targetBudget.remaining_balance, alloc.amount, 'remainingBalance'),
              warningNotified: targetBudget.warning_notified
            },
            now
          );
        }

        return toTransactionDto(created, {
          walletBalance: newWalletBalance,
          allocations: allocations.map((a) => ({
            categoryId: a.categoryId,
            categoryName: categoryById.get(a.categoryId)?.name,
            allocationKind: 'manual',
            amount: a.amount
          }))
        });
      });
    } catch (err) {
      if (isUniqueViolation(err) && body.source === 'ocr') {
        const existingOcr = body.ocrSubmissionKey
          ? await this.repo.findByOcrKey(db, spaceContext.spaceId, body.ocrSubmissionKey)
          : null;
        throw new AppError(
          ErrorCodes.DUPLICATE_OCR_SUBMISSION,
          409,
          'OCR submission key already processed',
          existingOcr ? { existingTransactionId: existingOcr.id } : undefined
        );
      }
      throw err;
    }

    await dispatchFcmBestEffort(db, pendingNotification);
    return result;
  }

  async updateTransaction(
    spaceContext: SpaceContext,
    actor: AuthUser,
    transactionId: string,
    body: UpdateTransactionBody
  ): Promise<TransactionDto> {
    const db = await this.dbProvider();
    const now = new Date();
    const currentWibMonth = toWibYearMonth(now);
    const pendingNotifications: PersistedSpaceNotification[] = [];

    const updatedDto = await db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireActive: true
      });
      await this.spaceGuard.assertMonthNotSealed(tx, spaceContext.spaceId, currentWibMonth);

      const existing = await this.repo.findByIdInSpace(tx, spaceContext.spaceId, transactionId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Transaction not found');
      }

      if (existing.yearMonth !== currentWibMonth) {
        throw new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Closed monthly periods are read-only');
      }

      if (liveSpace.role !== 'owner') {
        if (existing.type !== 'expense' || existing.createdBy !== actor.id) {
          throw new AppError(
            ErrorCodes.OWNER_ROLE_REQUIRED,
            403,
            'Members can only edit their own expense transactions'
          );
        }
      }

      if (existing.type === 'expense' && body.allocations !== undefined) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'allocations cannot be set on expense transactions');
      }

      const nextWalletId = body.walletId ?? existing.walletId;
      const nextCategoryId = body.categoryId ?? existing.categoryId;
      const nextAmount = body.amount ?? Number(existing.amount);
      const nextOccurredDate = body.occurredDate ?? existing.occurredDate;
      const nextNote = body.note !== undefined ? body.note : existing.note;

      assertDateInOpenWibMonth(nextOccurredDate, now);

      const ledgerMutated =
        body.walletId !== undefined ||
        body.categoryId !== undefined ||
        body.amount !== undefined ||
        body.allocations !== undefined;

      const oldAllocations =
        existing.type === 'income' ? await this.repo.listAllocationsByTransactionId(tx, existing.id) : [];

      let nextAllocations = oldAllocations.map((a) => ({
        categoryId: a.categoryId,
        allocationKind: a.allocationKind,
        amount: Number(a.amount)
      }));

      if (existing.type === 'income') {
        if (body.allocations !== undefined) {
          validateUniqueAllocations(nextAmount, body.allocations);
          nextAllocations = body.allocations.map((a) => ({
            categoryId: a.categoryId,
            allocationKind: 'manual',
            amount: a.amount
          }));
        } else if (body.amount !== undefined && body.amount !== Number(existing.amount)) {
          throw new AppError(
            ErrorCodes.ALLOCATION_SUM_MISMATCH,
            400,
            'Updated allocations are required when modifying an income amount'
          );
        }
      }

      const involvedCategoryIds = [
        existing.categoryId,
        nextCategoryId,
        ...oldAllocations.map((a) => a.categoryId),
        ...nextAllocations.map((a) => a.categoryId)
      ];
      const foundCategories = await this.budgetingRepo.findCategoriesByIdsInSpace(
        tx,
        spaceContext.spaceId,
        involvedCategoryIds
      );
      const catById = new Map(foundCategories.map((c) => [c.id, c]));

      const oldMainCat = catById.get(existing.categoryId);
      const nextMainCat = catById.get(nextCategoryId);
      if (!nextMainCat) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
      }
      if (nextCategoryId !== existing.categoryId && nextMainCat.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Target category is archived');
      }
      if (nextMainCat.type !== existing.type) {
        throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 400, 'Category type does not match transaction type');
      }

      if (existing.type === 'expense') {
        if (
          ledgerMutated &&
          oldMainCat?.status === 'archived' &&
          (nextCategoryId !== existing.categoryId || nextAmount < Number(existing.amount))
        ) {
          throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Cannot restore budget to an archived category');
        }
        if (liveSpace.role === 'member') {
          const oldPerm = await this.repo.hasMemberCategoryPermission(
            tx,
            spaceContext.spaceId,
            actor.id,
            existing.categoryId
          );
          const newPerm =
            nextCategoryId === existing.categoryId
              ? oldPerm
              : await this.repo.hasMemberCategoryPermission(tx, spaceContext.spaceId, actor.id, nextCategoryId);
          if (!oldPerm || !newPerm) {
            throw new AppError(
              ErrorCodes.CATEGORY_PERMISSION_DENIED,
              403,
              'You do not have permission for this expense category'
            );
          }
        }
        if (nextMainCat.isSystem && !hasValidDanaSisaNote(nextNote)) {
          throw new AppError(
            ErrorCodes.DANA_SISA_NOTE_REQUIRED,
            400,
            '"Dana Sisa" expenses require a note with at least 3 non-whitespace characters'
          );
        }
      } else {
        for (const alloc of nextAllocations) {
          const allocCat = catById.get(alloc.categoryId);
          if (!allocCat) {
            throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Allocation category not found');
          }
          if (allocCat.type !== 'expense') {
            throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 400, 'Allocations must target expense categories');
          }
          if (body.allocations !== undefined && allocCat.status === 'archived') {
            throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, `Category "${allocCat.name}" is archived`);
          }
        }
      }

      const lockedWallets = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [
        existing.walletId,
        nextWalletId
      ]);
      const walletMap = new Map(lockedWallets.map((w) => [w.id, { ...w }]));

      const oldWallet = walletMap.get(existing.walletId);
      const targetWallet = walletMap.get(nextWalletId);
      assertOperationalWallet(oldWallet, 'RDN wallets cannot be used for regular transactions');
      assertOperationalWallet(targetWallet, 'RDN wallets cannot be used for regular transactions');

      const budgetCatIds =
        existing.type === 'expense'
          ? [existing.categoryId, nextCategoryId]
          : [...oldAllocations.map((a) => a.categoryId), ...nextAllocations.map((a) => a.categoryId)];
      const lockedBudgets = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
        tx,
        spaceContext.spaceId,
        existing.yearMonth,
        budgetCatIds
      );
      const budgetState = new Map<string, LockedMonthlyBudgetRow>(lockedBudgets.map((b) => [b.category_id, { ...b }]));
      const originalAllocatedByCatId = new Map(lockedBudgets.map((b) => [b.category_id, b.allocated_amount]));

      if (ledgerMutated) {
        if (existing.type === 'income') {
          const maxSafeBig = BigInt(Number.MAX_SAFE_INTEGER);
          const walletBalBig = new Map<string, bigint>(lockedWallets.map((w) => [w.id, BigInt(w.balance)]));
          walletBalBig.set(existing.walletId, walletBalBig.get(existing.walletId)! - BigInt(existing.amount));
          walletBalBig.set(nextWalletId, walletBalBig.get(nextWalletId)! + BigInt(nextAmount));

          for (const [wId, balBig] of walletBalBig.entries()) {
            if (balBig < 0n) {
              throw new AppError(
                ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
                422,
                'Updating this income would leave wallet balance negative'
              );
            }
            if (balBig > maxSafeBig) {
              throw new AppError(
                ErrorCodes.VALIDATION_ERROR,
                422,
                `walletBalance exceeds maximum safe IDR integer (${Number.MAX_SAFE_INTEGER})`
              );
            }
            walletMap.get(wId)!.balance = Number(balBig);
          }

          const allocBig = new Map<string, bigint>(
            lockedBudgets.map((b) => [b.category_id, BigInt(b.allocated_amount)])
          );
          const remBig = new Map<string, bigint>(
            lockedBudgets.map((b) => [b.category_id, BigInt(b.remaining_balance)])
          );
          for (const alloc of oldAllocations) {
            allocBig.set(alloc.categoryId, allocBig.get(alloc.categoryId)! - BigInt(alloc.amount));
            remBig.set(alloc.categoryId, remBig.get(alloc.categoryId)! - BigInt(alloc.amount));
          }
          for (const alloc of nextAllocations) {
            allocBig.set(alloc.categoryId, allocBig.get(alloc.categoryId)! + BigInt(alloc.amount));
            remBig.set(alloc.categoryId, remBig.get(alloc.categoryId)! + BigInt(alloc.amount));
          }

          for (const b of budgetState.values()) {
            const nextAlloc = allocBig.get(b.category_id)!;
            const nextRem = remBig.get(b.category_id)!;
            if (nextAlloc < 0n || nextRem < 0n) {
              throw new AppError(
                ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
                422,
                'Updating this income would make a category budget negative'
              );
            }
            if (nextAlloc > maxSafeBig) {
              throw new AppError(
                ErrorCodes.VALIDATION_ERROR,
                422,
                `allocatedAmount exceeds maximum safe IDR integer (${Number.MAX_SAFE_INTEGER})`
              );
            }
            if (nextRem > maxSafeBig) {
              throw new AppError(
                ErrorCodes.VALIDATION_ERROR,
                422,
                `remainingBalance exceeds maximum safe IDR integer (${Number.MAX_SAFE_INTEGER})`
              );
            }
            b.allocated_amount = Number(nextAlloc);
            b.remaining_balance = Number(nextRem);
          }

          // Check >= 80% warning on any non-system category whose allocated budget decreased
          for (const b of budgetState.values()) {
            const origAlloc = originalAllocatedByCatId.get(b.category_id) ?? b.allocated_amount;
            const cat = catById.get(b.category_id);
            if (
              b.allocated_amount < origAlloc &&
              cat &&
              !cat.isSystem &&
              shouldTriggerBudgetWarning(b.allocated_amount, b.spent_amount, b.warning_notified)
            ) {
              b.warning_notified = true;
              const notif = await insertBudgetWarningNotificationInTx(tx, {
                spaceId: spaceContext.spaceId,
                categoryId: cat.id,
                categoryName: cat.name,
                yearMonth: existing.yearMonth,
                spentAmount: b.spent_amount,
                allocatedAmount: b.allocated_amount
              });
              if (notif) pendingNotifications.push(notif);
            }
          }
        } else {
          oldWallet.balance = assertSafeIdrSum(oldWallet.balance, Number(existing.amount), 'walletBalance');
          const oldB = budgetState.get(existing.categoryId)!;
          const nextSpent = oldB.spent_amount - Number(existing.amount);
          if (nextSpent < 0) {
            throw new AppError(
              ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
              422,
              'Reversing this expense would make spent amount negative'
            );
          }
          oldB.spent_amount = nextSpent;
          oldB.remaining_balance = assertSafeIdrSum(
            oldB.remaining_balance,
            Number(existing.amount),
            'remainingBalance'
          );

          if (targetWallet.balance < nextAmount) {
            throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance', {
              walletId: targetWallet.id,
              available: targetWallet.balance,
              required: nextAmount
            });
          }
          targetWallet.balance -= nextAmount;

          const targetB = budgetState.get(nextCategoryId)!;
          if (targetB.remaining_balance < nextAmount) {
            throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget');
          }
          targetB.spent_amount = assertSafeIdrSum(targetB.spent_amount, nextAmount, 'spentAmount');
          targetB.remaining_balance -= nextAmount;

          if (
            !nextMainCat.isSystem &&
            shouldTriggerBudgetWarning(targetB.allocated_amount, targetB.spent_amount, targetB.warning_notified)
          ) {
            targetB.warning_notified = true;
            const notif = await insertBudgetWarningNotificationInTx(tx, {
              spaceId: spaceContext.spaceId,
              categoryId: nextMainCat.id,
              categoryName: nextMainCat.name,
              yearMonth: existing.yearMonth,
              spentAmount: targetB.spent_amount,
              allocatedAmount: targetB.allocated_amount
            });
            if (notif) pendingNotifications.push(notif);
          }
        }

        for (const w of walletMap.values()) {
          await this.walletsRepo.updateWalletBalance(tx, w.id, w.balance, now);
        }
        for (const b of budgetState.values()) {
          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
            spaceContext.spaceId,
            b.id,
            {
              allocatedAmount: b.allocated_amount,
              spentAmount: b.spent_amount,
              remainingBalance: b.remaining_balance,
              warningNotified: b.warning_notified
            },
            now
          );
        }
      }

      const updated = await this.repo.updateTransaction(tx, spaceContext.spaceId, existing.id, {
        walletId: nextWalletId,
        categoryId: nextCategoryId,
        amount: nextAmount,
        occurredDate: nextOccurredDate,
        occurredAt: body.occurredDate ? now : existing.occurredAt,
        yearMonth: nextOccurredDate.slice(0, 7),
        note: nextNote,
        updatedBy: actor.id,
        updatedAt: now
      });

      if (existing.type === 'income' && body.allocations !== undefined) {
        await this.repo.deleteAllocationsByTransactionId(tx, spaceContext.spaceId, existing.id);
        await this.repo.insertAllocations(
          tx,
          nextAllocations.map((a) => ({
            spaceId: spaceContext.spaceId,
            transactionId: existing.id,
            categoryId: a.categoryId,
            allocationKind: a.allocationKind,
            amount: a.amount
          }))
        );
      }

      return toTransactionDto(updated, {
        walletBalance: targetWallet.balance,
        ...(existing.type === 'expense'
          ? { categoryRemainingBalance: budgetState.get(nextCategoryId)!.remaining_balance }
          : {
              allocations: nextAllocations.map((a) => ({
                categoryId: a.categoryId,
                categoryName: catById.get(a.categoryId)?.name,
                allocationKind: a.allocationKind,
                amount: a.amount
              }))
            })
      });
    });

    for (const notif of pendingNotifications) {
      await dispatchFcmBestEffort(db, notif);
    }
    return updatedDto;
  }

  async deleteTransaction(
    spaceContext: SpaceContext,
    actor: AuthUser,
    transactionId: string
  ): Promise<{ deleted: true; id: string }> {
    const db = await this.dbProvider();
    const now = new Date();
    const currentWibMonth = toWibYearMonth(now);
    const pendingNotifications: PersistedSpaceNotification[] = [];

    const deletedResult = await db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireActive: true
      });
      await this.spaceGuard.assertMonthNotSealed(tx, spaceContext.spaceId, currentWibMonth);

      const existing = await this.repo.findByIdInSpace(tx, spaceContext.spaceId, transactionId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Transaction not found');
      }

      if (existing.yearMonth !== currentWibMonth) {
        throw new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Closed monthly periods are read-only');
      }

      if (liveSpace.role !== 'owner') {
        if (existing.type !== 'expense' || existing.createdBy !== actor.id) {
          throw new AppError(
            ErrorCodes.OWNER_ROLE_REQUIRED,
            403,
            'Members can only delete their own expense transactions'
          );
        }
        const permitted = await this.repo.hasMemberCategoryPermission(
          tx,
          spaceContext.spaceId,
          actor.id,
          existing.categoryId
        );
        if (!permitted) {
          throw new AppError(
            ErrorCodes.CATEGORY_PERMISSION_DENIED,
            403,
            'You do not have permission for this category'
          );
        }
      }

      const oldAllocations =
        existing.type === 'income' ? await this.repo.listAllocationsByTransactionId(tx, existing.id) : [];

      const lockedWallets = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [existing.walletId]);
      const wallet = lockedWallets[0];
      assertOperationalWallet(wallet, 'RDN wallets cannot be used for regular transactions');

      const budgetCatIds = existing.type === 'income' ? oldAllocations.map((a) => a.categoryId) : [existing.categoryId];
      const lockedBudgets = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
        tx,
        spaceContext.spaceId,
        existing.yearMonth,
        budgetCatIds
      );
      const budgetByCatId = new Map(lockedBudgets.map((b) => [b.category_id, { ...b }]));

      if (existing.type === 'income') {
        const nextWalletBal = wallet.balance - Number(existing.amount);
        if (nextWalletBal < 0) {
          throw new AppError(
            ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
            422,
            'Reversing this income would make wallet balance negative'
          );
        }

        // Aggregate multiple allocation rows per categoryId (e.g. "Dana Sisa" rule line + rounding remainder)
        const totalDeductionByCat = new Map<string, number>();
        for (const alloc of oldAllocations) {
          const prevTotal = totalDeductionByCat.get(alloc.categoryId) ?? 0;
          totalDeductionByCat.set(alloc.categoryId, assertSafeIdrSum(prevTotal, Number(alloc.amount), 'allocations'));
        }

        for (const [catId, deductAmt] of totalDeductionByCat.entries()) {
          const b = budgetByCatId.get(catId)!;
          if (b.allocated_amount - deductAmt < 0 || b.remaining_balance - deductAmt < 0) {
            throw new AppError(
              ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
              422,
              'Reversing this income would make category budget negative'
            );
          }
        }

        const catRows = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
          ...totalDeductionByCat.keys()
        ]);
        const catById = new Map(catRows.map((c) => [c.id, c]));

        await this.walletsRepo.updateWalletBalance(tx, wallet.id, nextWalletBal, now);
        for (const [catId, deductAmt] of totalDeductionByCat.entries()) {
          const b = budgetByCatId.get(catId)!;
          const nextAllocated = b.allocated_amount - deductAmt;
          const nextRemaining = b.remaining_balance - deductAmt;
          const cat = catById.get(catId);
          const warn =
            Boolean(cat && !cat.isSystem) &&
            shouldTriggerBudgetWarning(nextAllocated, b.spent_amount, b.warning_notified);

          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
            spaceContext.spaceId,
            b.id,
            {
              allocatedAmount: nextAllocated,
              spentAmount: b.spent_amount,
              remainingBalance: nextRemaining,
              warningNotified: b.warning_notified || warn
            },
            now
          );

          if (warn && cat) {
            const notif = await insertBudgetWarningNotificationInTx(tx, {
              spaceId: spaceContext.spaceId,
              categoryId: cat.id,
              categoryName: cat.name,
              yearMonth: existing.yearMonth,
              spentAmount: b.spent_amount,
              allocatedAmount: nextAllocated
            });
            if (notif) pendingNotifications.push(notif);
          }
        }
      } else {
        const [expenseCat] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
          existing.categoryId
        ]);
        if (expenseCat?.status === 'archived') {
          throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Cannot restore budget to an archived category');
        }

        const b = budgetByCatId.get(existing.categoryId)!;
        const nextSpent = b.spent_amount - Number(existing.amount);
        if (nextSpent < 0) {
          throw new AppError(
            ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
            422,
            'Reversing this expense would make category spend negative'
          );
        }
        await this.walletsRepo.updateWalletBalance(
          tx,
          wallet.id,
          assertSafeIdrSum(wallet.balance, Number(existing.amount), 'walletBalance'),
          now
        );
        await this.budgetingRepo.updateMonthlyBudgetRow(
          tx,
          spaceContext.spaceId,
          b.id,
          {
            allocatedAmount: b.allocated_amount,
            spentAmount: nextSpent,
            remainingBalance: assertSafeIdrSum(b.remaining_balance, Number(existing.amount), 'remainingBalance'),
            warningNotified: b.warning_notified
          },
          now
        );
      }

      await this.repo.softDeleteTransaction(tx, spaceContext.spaceId, existing.id, actor.id, now);
      return { deleted: true as const, id: existing.id };
    });

    for (const notif of pendingNotifications) {
      await dispatchFcmBestEffort(db, notif);
    }
    return deletedResult;
  }
}
