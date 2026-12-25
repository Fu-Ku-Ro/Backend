import { DbExecutor, recurringSchedules } from '../../db';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import {
  allocateByBudgetingRule,
  assertSafeIdrSum,
  hasValidDanaSisaNote,
  shouldTriggerBudgetWarning
} from '../money/idr';
import {
  insertBudgetWarningNotificationInTx,
  insertSpaceNotificationInTx,
  PersistedSpaceNotification
} from '../notifications/dispatcher';
import { BudgetingRepository } from '../../modules/budgeting/repository';
import { TransactionsRepository } from '../../modules/transactions/repository';
import { toTransactionDto, TransactionDto } from '../../modules/transactions/service';
import { assertOperationalWallet, WalletsRepository } from '../../modules/wallets/repository';

export interface ExecuteRecurringScheduleParams {
  schedule: typeof recurringSchedules.$inferSelect;
  occurredDate: string;
  actorUserId: string;
  now: Date;
  walletsRepo: WalletsRepository;
  budgetingRepo: BudgetingRepository;
  txRepo: TransactionsRepository;
}

export interface ExecuteRecurringScheduleResult {
  transactionDto: TransactionDto;
  notifications: PersistedSpaceNotification[];
}

/**
 * Shared ACID executor for both scheduled daily-wib runs and manual Owner retries.
 * Assumes caller already holds lockSpaceRow(tx, schedule.spaceId).
 */
export async function executeRecurringScheduleInTx(
  tx: DbExecutor,
  params: ExecuteRecurringScheduleParams
): Promise<ExecuteRecurringScheduleResult> {
  const { schedule, occurredDate, actorUserId, now, walletsRepo, budgetingRepo, txRepo } = params;
  const yearMonth = occurredDate.slice(0, 7);
  const amount = Number(schedule.amount);
  const notifications: PersistedSpaceNotification[] = [];

  const [wallet] = await walletsRepo.lockWalletsInOrder(tx, schedule.spaceId, [schedule.walletId]);
  assertOperationalWallet(wallet, 'RDN wallets cannot be used for recurring schedules');

  const [scheduleCat] = await budgetingRepo.findCategoriesByIdsInSpace(tx, schedule.spaceId, [schedule.categoryId]);
  if (!scheduleCat) {
    throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Schedule category not found');
  }
  if (scheduleCat.status === 'archived') {
    throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Schedule category is archived');
  }
  const expectedType = schedule.purpose === 'rule_income' ? 'income' : 'expense';
  if (scheduleCat.type !== expectedType) {
    throw new AppError(
      ErrorCodes.CATEGORY_TYPE_MISMATCH,
      400,
      `Schedule purpose ${schedule.purpose} requires an ${expectedType} category`
    );
  }

  let transactionDto: TransactionDto;

  if (schedule.purpose === 'fixed_expense') {
    if (scheduleCat.isSystem && !hasValidDanaSisaNote(schedule.note)) {
      throw new AppError(
        ErrorCodes.DANA_SISA_NOTE_REQUIRED,
        400,
        '"Dana Sisa" schedules require a descriptive note with at least 3 non-whitespace characters'
      );
    }

    if (wallet.balance < amount) {
      throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance', {
        walletId: wallet.id,
        available: wallet.balance,
        required: amount
      });
    }

    const [targetBudget] = await budgetingRepo.ensureAndLockMonthlyBudgets(tx, schedule.spaceId, yearMonth, [
      scheduleCat.id
    ]);
    if (targetBudget.remaining_balance < amount) {
      throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget', {
        remainingBalance: targetBudget.remaining_balance,
        requestedAmount: amount
      });
    }

    const newWalletBal = wallet.balance - amount;
    const newSpent = assertSafeIdrSum(targetBudget.spent_amount, amount, 'spentAmount');
    const newRemaining = targetBudget.remaining_balance - amount;
    const warn =
      !scheduleCat.isSystem &&
      shouldTriggerBudgetWarning(targetBudget.allocated_amount, newSpent, targetBudget.warning_notified);

    await walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBal, now);
    await budgetingRepo.updateMonthlyBudgetRow(
      tx,
      schedule.spaceId,
      targetBudget.id,
      {
        allocatedAmount: targetBudget.allocated_amount,
        spentAmount: newSpent,
        remainingBalance: newRemaining,
        warningNotified: targetBudget.warning_notified || warn
      },
      now
    );

    const createdTx = await txRepo.insertTransaction(tx, {
      spaceId: schedule.spaceId,
      type: 'expense',
      walletId: wallet.id,
      categoryId: scheduleCat.id,
      amount,
      occurredDate,
      occurredAt: now,
      yearMonth,
      note: schedule.note,
      source: 'recurring',
      ocrSubmissionKey: null,
      recurringScheduleId: schedule.id,
      createdBy: actorUserId,
      updatedBy: null
    });

    if (warn) {
      const warningNotif = await insertBudgetWarningNotificationInTx(tx, {
        spaceId: schedule.spaceId,
        categoryId: scheduleCat.id,
        categoryName: scheduleCat.name,
        yearMonth,
        spentAmount: newSpent,
        allocatedAmount: targetBudget.allocated_amount
      });
      if (warningNotif) notifications.push(warningNotif);
    }

    const successNotif = await insertSpaceNotificationInTx(tx, {
      spaceId: schedule.spaceId,
      eventType: 'RECURRING_EXECUTION_SUCCEEDED',
      priority: 'low',
      title: 'Recurring expense executed',
      message: `Recurring expense of IDR ${amount.toLocaleString('en-US')} for ${scheduleCat.name} ran on ${occurredDate}.`,
      relatedEntityType: 'recurring_schedule',
      relatedEntityId: schedule.id
    });
    if (successNotif) notifications.push(successNotif);

    transactionDto = toTransactionDto(createdTx, {
      walletBalance: newWalletBal,
      categoryRemainingBalance: newRemaining
    });

    return { transactionDto, notifications };
  }

  // rule_income path — requires a matching active Budgeting Rule with all active expense categories
  const danaSisa = await budgetingRepo.findDanaSisaCategory(tx, schedule.spaceId);
  if (!danaSisa) {
    throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'System "Dana Sisa" category not found');
  }

  const activeRule = await budgetingRepo.findActiveRule(tx, schedule.spaceId);
  if (!activeRule || activeRule.incomeCategoryId !== schedule.categoryId) {
    throw new AppError(
      ErrorCodes.RECURRING_INVALID_SCHEDULE,
      422,
      'No active Budgeting Rule matches this rule_income schedule'
    );
  }

  const lines = await budgetingRepo.listRuleLinesByRuleIds(tx, [activeRule.id]);
  if (lines.length === 0 || !lines.every((l) => l.categoryStatus === 'active')) {
    throw new AppError(
      ErrorCodes.RECURRING_INVALID_SCHEDULE,
      422,
      'Active Budgeting Rule has missing or archived expense categories'
    );
  }

  const split = allocateByBudgetingRule(
    amount,
    lines.map((l) => ({ expenseCategoryId: l.expenseCategoryId, percentage: Number(l.percentage) }))
  );
  const categoryNameById = new Map(lines.map((l) => [l.expenseCategoryId, l.categoryName]));
  categoryNameById.set(danaSisa.id, danaSisa.name);

  const allocationRows: Array<{
    categoryId: string;
    allocationKind: 'rule' | 'rounding_remainder';
    amount: number;
  }> = [];

  for (const item of split.allocations) {
    if (item.amount > 0) {
      allocationRows.push({
        categoryId: item.expenseCategoryId,
        allocationKind: 'rule',
        amount: item.amount
      });
    }
  }
  if (split.danaSisaRemainder > 0) {
    allocationRows.push({
      categoryId: danaSisa.id,
      allocationKind: 'rounding_remainder',
      amount: split.danaSisaRemainder
    });
  }

  const lockedBudgets = await budgetingRepo.ensureAndLockMonthlyBudgets(
    tx,
    schedule.spaceId,
    yearMonth,
    allocationRows.map((a) => a.categoryId)
  );
  const budgetByCatId = new Map(lockedBudgets.map((b) => [b.category_id, b]));

  const newWalletBal = assertSafeIdrSum(wallet.balance, amount, 'walletBalance');
  await walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBal, now);

  const createdTx = await txRepo.insertTransaction(tx, {
    spaceId: schedule.spaceId,
    type: 'income',
    walletId: wallet.id,
    categoryId: schedule.categoryId,
    amount,
    occurredDate,
    occurredAt: now,
    yearMonth,
    note: schedule.note,
    source: 'recurring',
    ocrSubmissionKey: null,
    recurringScheduleId: schedule.id,
    createdBy: actorUserId,
    updatedBy: null
  });

  await txRepo.insertAllocations(
    tx,
    allocationRows.map((a) => ({
      spaceId: schedule.spaceId,
      transactionId: createdTx.id,
      categoryId: a.categoryId,
      allocationKind: a.allocationKind,
      amount: a.amount
    }))
  );

  for (const a of allocationRows) {
    const b = budgetByCatId.get(a.categoryId)!;
    b.allocated_amount = assertSafeIdrSum(b.allocated_amount, a.amount, 'allocatedAmount');
    b.remaining_balance = assertSafeIdrSum(b.remaining_balance, a.amount, 'remainingBalance');
  }
  for (const b of budgetByCatId.values()) {
    await budgetingRepo.updateMonthlyBudgetRow(
      tx,
      schedule.spaceId,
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

  const successNotif = await insertSpaceNotificationInTx(tx, {
    spaceId: schedule.spaceId,
    eventType: 'RECURRING_EXECUTION_SUCCEEDED',
    priority: 'medium',
    title: 'Recurring income allocated',
    message: `Recurring income of IDR ${amount.toLocaleString('en-US')} for ${scheduleCat.name} ran on ${occurredDate}.`,
    relatedEntityType: 'recurring_schedule',
    relatedEntityId: schedule.id
  });
  if (successNotif) notifications.push(successNotif);

  transactionDto = toTransactionDto(createdTx, {
    walletBalance: newWalletBal,
    allocations: allocationRows.map((a) => ({
      categoryId: a.categoryId,
      categoryName: categoryNameById.get(a.categoryId),
      allocationKind: a.allocationKind,
      amount: a.amount
    }))
  });

  return { transactionDto, notifications };
}
