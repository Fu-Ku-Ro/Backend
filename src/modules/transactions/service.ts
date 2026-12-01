import { getDb } from '../../config/db';
import { AppDb, DbExecutor } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolation } from '../../shared/errors/pgErrors';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import { hasValidDanaSisaNote, shouldTriggerBudgetWarning } from '../../shared/money/idr';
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
    total += item.amount;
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
    private readonly dbProvider: () => Promise<AppDb> = getDb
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

        if (body.source === 'ocr' && body.ocrSubmissionKey) {
          const existingOcr = await this.repo.findByOcrKey(tx, spaceContext.spaceId, body.ocrSubmissionKey);
          if (existingOcr) {
            throw new AppError(ErrorCodes.DUPLICATE_OCR_SUBMISSION, 409, 'OCR submission key already processed');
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
            422,
            `Category "${mainCategory.name}" does not match transaction type ${body.type}`
          );
        }

        if (body.type === 'expense') {
          if (spaceContext.role === 'member') {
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
                422,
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
            availableBalance: wallet.balance,
            requestedAmount: body.amount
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
          const newSpent = targetBudget.spent_amount + body.amount;
          const newRemaining = targetBudget.remaining_balance - body.amount;
          const warn =
            !mainCategory.isSystem &&
            shouldTriggerBudgetWarning(targetBudget.allocated_amount, newSpent, targetBudget.warning_notified);

          await this.walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBalance, now);
          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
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
        const newWalletBalance = wallet.balance + body.amount;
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
            targetBudget.id,
            {
              allocatedAmount: targetBudget.allocated_amount + alloc.amount,
              spentAmount: targetBudget.spent_amount,
              remainingBalance: targetBudget.remaining_balance + alloc.amount,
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
        throw new AppError(ErrorCodes.DUPLICATE_OCR_SUBMISSION, 409, 'OCR submission key already processed');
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
    let pendingNotification: PersistedSpaceNotification | null = null;

    const updatedDto = await db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);

      const existing = await this.repo.findByIdInSpace(tx, spaceContext.spaceId, transactionId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Transaction not found');
      }

      if (existing.yearMonth !== currentWibMonth) {
        throw new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Closed monthly periods are read-only');
      }

      if (spaceContext.role !== 'owner') {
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

      const nextMainCat = catById.get(nextCategoryId);
      if (!nextMainCat) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
      }
      if (nextCategoryId !== existing.categoryId && nextMainCat.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Target category is archived');
      }
      if (nextMainCat.type !== existing.type) {
        throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 422, 'Category type does not match transaction type');
      }

      if (existing.type === 'expense') {
        if (spaceContext.role === 'member') {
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
            throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 422, 'Allocations must target expense categories');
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

      assertOperationalWallet(walletMap.get(nextWalletId), 'RDN wallets cannot be used for regular transactions');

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

      // Step 1: Reverse old transaction effect and guard non-negativity
      const oldWallet = walletMap.get(existing.walletId);
      if (!oldWallet) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Original wallet not found');
      }

      const targetWallet = walletMap.get(nextWalletId)!;
      if (existing.type === 'income') {
        oldWallet.balance -= Number(existing.amount);
        for (const alloc of oldAllocations) {
          const b = budgetState.get(alloc.categoryId)!;
          b.allocated_amount -= Number(alloc.amount);
          b.remaining_balance -= Number(alloc.amount);
        }

        targetWallet.balance += nextAmount;
        for (const alloc of nextAllocations) {
          const b = budgetState.get(alloc.categoryId)!;
          b.allocated_amount += alloc.amount;
          b.remaining_balance += alloc.amount;
        }

        for (const w of walletMap.values()) {
          if (w.balance < 0) {
            throw new AppError(
              ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
              422,
              'Updating this income would leave wallet balance negative'
            );
          }
        }
        for (const b of budgetState.values()) {
          if (b.allocated_amount < 0 || b.remaining_balance < 0) {
            throw new AppError(
              ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
              422,
              'Updating this income would make a category budget negative'
            );
          }
        }
      } else {
        oldWallet.balance += Number(existing.amount);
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
        oldB.remaining_balance += Number(existing.amount);

        if (targetWallet.balance < nextAmount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance');
        }
        targetWallet.balance -= nextAmount;

        const targetB = budgetState.get(nextCategoryId)!;
        if (targetB.remaining_balance < nextAmount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget');
        }
        targetB.spent_amount += nextAmount;
        targetB.remaining_balance -= nextAmount;

        if (
          !nextMainCat.isSystem &&
          shouldTriggerBudgetWarning(targetB.allocated_amount, targetB.spent_amount, targetB.warning_notified)
        ) {
          targetB.warning_notified = true;
          pendingNotification = await insertBudgetWarningNotificationInTx(tx, {
            spaceId: spaceContext.spaceId,
            categoryId: nextMainCat.id,
            categoryName: nextMainCat.name,
            yearMonth: existing.yearMonth,
            spentAmount: targetB.spent_amount,
            allocatedAmount: targetB.allocated_amount
          });
        }
      }

      const ledgerMutated =
        body.walletId !== undefined ||
        body.categoryId !== undefined ||
        body.amount !== undefined ||
        body.allocations !== undefined;

      if (ledgerMutated) {
        for (const w of walletMap.values()) {
          await this.walletsRepo.updateWalletBalance(tx, w.id, w.balance, now);
        }
        for (const b of budgetState.values()) {
          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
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

      const updated = await this.repo.updateTransaction(tx, existing.id, {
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
        await this.repo.deleteAllocationsByTransactionId(tx, existing.id);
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

    await dispatchFcmBestEffort(db, pendingNotification);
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

    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);

      const existing = await this.repo.findByIdInSpace(tx, spaceContext.spaceId, transactionId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Transaction not found');
      }

      if (existing.yearMonth !== currentWibMonth) {
        throw new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Closed monthly periods are read-only');
      }

      if (spaceContext.role !== 'owner') {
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
      if (!wallet) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Wallet not found');
      }

      const budgetCatIds = existing.type === 'income' ? oldAllocations.map((a) => a.categoryId) : [existing.categoryId];
      const lockedBudgets = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
        tx,
        spaceContext.spaceId,
        existing.yearMonth,
        budgetCatIds
      );
      const budgetByCatId = new Map(lockedBudgets.map((b) => [b.category_id, b]));

      if (existing.type === 'income') {
        const nextWalletBal = wallet.balance - Number(existing.amount);
        if (nextWalletBal < 0) {
          throw new AppError(
            ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
            422,
            'Reversing this income would make wallet balance negative'
          );
        }
        for (const alloc of oldAllocations) {
          const b = budgetByCatId.get(alloc.categoryId)!;
          if (b.allocated_amount - Number(alloc.amount) < 0 || b.remaining_balance - Number(alloc.amount) < 0) {
            throw new AppError(
              ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
              422,
              'Reversing this income would make category budget negative'
            );
          }
        }

        await this.walletsRepo.updateWalletBalance(tx, wallet.id, nextWalletBal, now);
        for (const alloc of oldAllocations) {
          const b = budgetByCatId.get(alloc.categoryId)!;
          await this.budgetingRepo.updateMonthlyBudgetRow(
            tx,
            b.id,
            {
              allocatedAmount: b.allocated_amount - Number(alloc.amount),
              spentAmount: b.spent_amount,
              remainingBalance: b.remaining_balance - Number(alloc.amount),
              warningNotified: b.warning_notified
            },
            now
          );
        }
      } else {
        const b = budgetByCatId.get(existing.categoryId)!;
        const nextSpent = b.spent_amount - Number(existing.amount);
        if (nextSpent < 0) {
          throw new AppError(
            ErrorCodes.REVERSAL_NEGATIVE_BALANCE,
            422,
            'Reversing this expense would make category spend negative'
          );
        }
        await this.walletsRepo.updateWalletBalance(tx, wallet.id, wallet.balance + Number(existing.amount), now);
        await this.budgetingRepo.updateMonthlyBudgetRow(
          tx,
          b.id,
          {
            allocatedAmount: b.allocated_amount,
            spentAmount: nextSpent,
            remainingBalance: b.remaining_balance + Number(existing.amount),
            warningNotified: b.warning_notified
          },
          now
        );
      }

      await this.repo.softDeleteTransaction(tx, existing.id, actor.id, now);
      return { deleted: true as const, id: existing.id };
    });
  }
}
