import { getDb } from '../../config/db';
import { AppDb, DbExecutor, recurringSchedules } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { logger } from '../../shared/logging/logger';
import { allocateByBudgetingRule, shouldTriggerBudgetWarning } from '../../shared/money/idr';
import {
  dispatchFcmBestEffort,
  insertBudgetWarningNotificationInTx,
  insertSpaceNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { computeNextRunDateWib, RecurringFrequency } from '../../shared/time/recurring';
import { getPreviousYearMonth, isLastDayOfWibMonth, toWibDateString } from '../../shared/time/wib';
import { BudgetingRepository } from '../budgeting/repository';
import { SummariesRepository } from '../summaries/repository';
import { WalletsRepository } from '../wallets/repository';
import { TransactionsRepository } from '../transactions/repository';
import { InternalJobsRepository } from './repository';
import { RunInternalJobBody } from './schema';

export interface InternalJobBatchResult {
  targetWibDate: string;
  skipped: boolean;
  reason?: string;
  spacesProcessed?: number;
  spacesSucceeded?: number;
  spacesFailed?: number;
  nextCursorSpaceId?: string | null;
}

export class InternalJobsService {
  constructor(
    private readonly repo: InternalJobsRepository = new InternalJobsRepository(),
    private readonly budgetingRepo: BudgetingRepository = new BudgetingRepository(),
    private readonly walletsRepo: WalletsRepository = new WalletsRepository(),
    private readonly txRepo: TransactionsRepository = new TransactionsRepository(),
    private readonly summariesRepo: SummariesRepository = new SummariesRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly clock: () => Date = () => new Date()
  ) {}

  private async executeMonthEndResetForSpace(
    tx: DbExecutor,
    spaceId: string,
    yearMonth: string,
    now: Date
  ): Promise<void> {
    await this.budgetingRepo.lockSpaceRow(tx, spaceId);
    const alreadyDone = await this.repo.hasCompletedSpaceJob(tx, spaceId, 'month_end_reset', yearMonth);
    if (alreadyDone) {
      return;
    }

    const danaSisa = await this.budgetingRepo.findDanaSisaCategory(tx, spaceId);
    if (danaSisa) {
      const [dsBudget] = await this.budgetingRepo.ensureAndLockMonthlyBudgets(tx, spaceId, yearMonth, [danaSisa.id]);
      const budgets = await this.repo.listMonthlyBudgetsForReset(tx, spaceId, yearMonth);

      let rolloverTotal = 0;
      for (const b of budgets) {
        const rem = Number(b.remainingBalance);
        if (!b.isSystem && rem > 0) {
          rolloverTotal += rem;
        }
      }

      if (rolloverTotal > 0) {
        await this.repo.zeroRegularRemainingBudgetsBulk(tx, spaceId, yearMonth, danaSisa.id, now);
        if (dsBudget) {
          await this.repo.creditDanaSisaRollover(tx, dsBudget.id, rolloverTotal, now);
        }
        await this.repo.propagateRolloverToSubsequentDanaSisaMonths(
          tx,
          spaceId,
          danaSisa.id,
          yearMonth,
          rolloverTotal,
          now
        );
      }
    }

    const summary = await this.summariesRepo.computeMonthlySummaryLive(tx, spaceId, yearMonth);
    await this.summariesRepo.upsertMonthlySummarySnapshot(tx, spaceId, summary, now);
    await this.repo.markSpaceJobCompleted(tx, spaceId, 'month_end_reset', yearMonth);
  }

  async runMonthEndReset(body: Partial<RunInternalJobBody>): Promise<InternalJobBatchResult> {
    const now = this.clock();
    const targetWibDate = toWibDateString(now);

    if (!isLastDayOfWibMonth(now)) {
      return {
        targetWibDate,
        skipped: true,
        reason: 'NOT_LAST_DAY_OF_WIB_MONTH'
      };
    }

    const db = await this.dbProvider();
    const batchSize = body.batchSize ?? 20;
    const yearMonth = targetWibDate.slice(0, 7);
    const runLogId = await this.repo.insertJobRunLog(db, {
      jobName: 'month-end-reset',
      targetWibDate,
      startedAt: now
    });

    let spacesProcessed = 0;
    let spacesSucceeded = 0;
    let spacesFailed = 0;
    let nextCursorSpaceId: string | null;
    const errorMessages: string[] = [];

    try {
      const { spaces, hasMore } = await this.repo.listSpacesBatch(db, body.cursorSpaceId, batchSize);
      spacesProcessed = spaces.length;
      nextCursorSpaceId = hasMore && spaces.length > 0 ? spaces[spaces.length - 1].id : null;

      for (const space of spaces) {
        try {
          await db.transaction(async (tx) => {
            await this.executeMonthEndResetForSpace(tx, space.id, yearMonth, now);
          });
          spacesSucceeded += 1;
        } catch (err) {
          spacesFailed += 1;
          const msg = err instanceof Error ? err.message : 'Unknown error';
          errorMessages.push(`${space.id}: ${msg}`);
          logger.error({ spaceId: space.id, error: msg }, 'month-end-reset space failure');
        }
      }
    } finally {
      const status = spacesFailed === 0 ? 'succeeded' : spacesSucceeded > 0 ? 'partial_failed' : 'failed';
      await this.repo.finishJobRunLog(db, runLogId, {
        status,
        spacesProcessed,
        spacesSucceeded,
        spacesFailed,
        errorSummary: errorMessages.length > 0 ? errorMessages.join('; ') : null,
        finishedAt: this.clock()
      });
    }

    return {
      targetWibDate,
      skipped: false,
      spacesProcessed,
      spacesSucceeded,
      spacesFailed,
      nextCursorSpaceId
    };
  }

  private async executeDueScheduleInSavepoint(
    tx: DbExecutor,
    schedule: typeof recurringSchedules.$inferSelect,
    targetWibDate: string,
    now: Date
  ): Promise<PersistedSpaceNotification | null> {
    const yearMonth = targetWibDate.slice(0, 7);
    const amount = Number(schedule.amount);

    const [wallet] = await this.walletsRepo.lockWalletsInOrder(tx, schedule.spaceId, [schedule.walletId]);
    if (!wallet || wallet.status !== 'active' || wallet.type === 'rdn') {
      throw new AppError(ErrorCodes.WALLET_BLOCKED, 422, 'Schedule wallet is unavailable');
    }

    const [category] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, schedule.spaceId, [schedule.categoryId]);
    if (!category || category.status !== 'active') {
      throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Schedule category is archived or missing');
    }

    if (schedule.purpose === 'fixed_expense') {
      if (wallet.balance < amount) {
        throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance');
      }
      const [budget] = await this.budgetingRepo.ensureAndLockMonthlyBudgets(tx, schedule.spaceId, yearMonth, [
        category.id
      ]);
      if (budget.remaining_balance < amount) {
        throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget');
      }

      const newWalletBal = wallet.balance - amount;
      const newSpent = budget.spent_amount + amount;
      const newRemaining = budget.remaining_balance - amount;
      const warn =
        !category.isSystem && shouldTriggerBudgetWarning(budget.allocated_amount, newSpent, budget.warning_notified);

      await this.walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBal, now);
      await this.budgetingRepo.updateMonthlyBudgetRow(
        tx,
        budget.id,
        {
          allocatedAmount: budget.allocated_amount,
          spentAmount: newSpent,
          remainingBalance: newRemaining,
          warningNotified: budget.warning_notified || warn
        },
        now
      );

      const createdTx = await this.txRepo.insertTransaction(tx, {
        spaceId: schedule.spaceId,
        type: 'expense',
        walletId: wallet.id,
        categoryId: category.id,
        amount,
        occurredDate: targetWibDate,
        occurredAt: now,
        yearMonth,
        note: schedule.note,
        source: 'recurring',
        ocrSubmissionKey: null,
        recurringScheduleId: schedule.id,
        createdBy: schedule.createdBy,
        updatedBy: null
      });

      let warningNotif: PersistedSpaceNotification | null = null;
      if (warn) {
        warningNotif = await insertBudgetWarningNotificationInTx(tx, {
          spaceId: schedule.spaceId,
          categoryId: category.id,
          categoryName: category.name,
          yearMonth,
          spentAmount: newSpent,
          allocatedAmount: budget.allocated_amount
        });
      }

      await this.repo.insertExecutionLog(tx, {
        spaceId: schedule.spaceId,
        scheduleId: schedule.id,
        scheduledDate: schedule.nextRunDate,
        status: 'succeeded',
        transactionId: createdTx.id,
        failureReason: null,
        executedAt: now
      });
      return warningNotif;
    }

    // rule_income execution
    const danaSisa = await this.budgetingRepo.findDanaSisaCategory(tx, schedule.spaceId);
    if (!danaSisa) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'System "Dana Sisa" category missing');
    }

    const activeRule = await this.budgetingRepo.findActiveRule(tx, schedule.spaceId);
    const allocationRows: Array<{
      categoryId: string;
      allocationKind: 'rule' | 'rounding_remainder';
      amount: number;
    }> = [];

    if (activeRule && activeRule.incomeCategoryId === schedule.categoryId) {
      const lines = await this.budgetingRepo.listRuleLinesByRuleIds(tx, [activeRule.id]);
      if (lines.length > 0 && lines.every((l) => l.categoryStatus === 'active')) {
        const split = allocateByBudgetingRule(
          amount,
          lines.map((l) => ({ expenseCategoryId: l.expenseCategoryId, percentage: Number(l.percentage) }))
        );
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
      }
    }

    if (allocationRows.length === 0) {
      allocationRows.push({ categoryId: danaSisa.id, allocationKind: 'rule', amount });
    }

    const lockedBudgets = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
      tx,
      schedule.spaceId,
      yearMonth,
      allocationRows.map((a) => a.categoryId)
    );
    const budgetMap = new Map(lockedBudgets.map((b) => [b.category_id, b]));

    await this.walletsRepo.updateWalletBalance(tx, wallet.id, wallet.balance + amount, now);
    const createdTx = await this.txRepo.insertTransaction(tx, {
      spaceId: schedule.spaceId,
      type: 'income',
      walletId: wallet.id,
      categoryId: schedule.categoryId,
      amount,
      occurredDate: targetWibDate,
      occurredAt: now,
      yearMonth,
      note: schedule.note,
      source: 'recurring',
      ocrSubmissionKey: null,
      recurringScheduleId: schedule.id,
      createdBy: schedule.createdBy,
      updatedBy: null
    });

    await this.txRepo.insertAllocations(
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
      const b = budgetMap.get(a.categoryId)!;
      b.allocated_amount += a.amount;
      b.remaining_balance += a.amount;
    }
    for (const b of budgetMap.values()) {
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

    await this.repo.insertExecutionLog(tx, {
      spaceId: schedule.spaceId,
      scheduleId: schedule.id,
      scheduledDate: schedule.nextRunDate,
      status: 'succeeded',
      transactionId: createdTx.id,
      failureReason: null,
      executedAt: now
    });

    return null;
  }

  async runDailyWib(body: Partial<RunInternalJobBody>): Promise<InternalJobBatchResult> {
    const now = this.clock();
    const targetWibDate = toWibDateString(now);
    const currentMonth = targetWibDate.slice(0, 7);
    const prevMonth = getPreviousYearMonth(currentMonth);

    const db = await this.dbProvider();
    const batchSize = body.batchSize ?? 20;
    const runLogId = await this.repo.insertJobRunLog(db, {
      jobName: 'daily-wib',
      targetWibDate,
      startedAt: now
    });

    let spacesProcessed = 0;
    let spacesSucceeded = 0;
    let spacesFailed = 0;
    let nextCursorSpaceId: string | null;
    const errorMessages: string[] = [];
    const batchNotifications: PersistedSpaceNotification[] = [];

    try {
      const { spaces, hasMore } = await this.repo.listSpacesBatch(db, body.cursorSpaceId, batchSize);
      spacesProcessed = spaces.length;
      nextCursorSpaceId = hasMore && spaces.length > 0 ? spaces[spaces.length - 1].id : null;

      for (const space of spaces) {
        const spaceNotifications: PersistedSpaceNotification[] = [];
        try {
          await db.transaction(async (tx) => {
            await this.budgetingRepo.lockSpaceRow(tx, space.id);

            // 1. Safeguard missed prior month-end reset on any day until marked complete
            const resetDone = await this.repo.hasCompletedSpaceJob(tx, space.id, 'month_end_reset', prevMonth);
            if (!resetDone) {
              await this.executeMonthEndResetForSpace(tx, space.id, prevMonth, now);
            }

            // 2. Promote any Scheduled Budgeting Rule whose effectiveMonth <= currentMonth
            await this.repo.promoteScheduledRuleForSpace(tx, space.id, currentMonth, now);

            // 3. Execute due recurring schedules (rule_income first) without auto-retry
            const dueSchedules = await this.repo.listDueRecurringSchedules(tx, space.id, targetWibDate);
            for (const schedule of dueSchedules) {
              const existingLog = await this.repo.findExecutionLogByScheduleAndDate(
                tx,
                schedule.id,
                schedule.nextRunDate
              );
              if (!existingLog) {
                try {
                  const savepointNotif = await tx.transaction(async (savepoint) =>
                    this.executeDueScheduleInSavepoint(savepoint, schedule, targetWibDate, now)
                  );
                  if (savepointNotif) {
                    spaceNotifications.push(savepointNotif);
                  }
                } catch (execErr) {
                  const reason = execErr instanceof Error ? execErr.message : 'Execution failed';
                  await this.repo.insertExecutionLog(tx, {
                    spaceId: space.id,
                    scheduleId: schedule.id,
                    scheduledDate: schedule.nextRunDate,
                    status: 'failed',
                    transactionId: null,
                    failureReason: reason,
                    executedAt: now
                  });
                  const failNotif = await insertSpaceNotificationInTx(tx, {
                    spaceId: space.id,
                    eventType: 'RECURRING_EXECUTION_FAILED',
                    priority: 'high',
                    title: 'Recurring schedule failed',
                    message: `Scheduled ${schedule.purpose} (${schedule.nextRunDate}) failed: ${reason}`,
                    relatedEntityType: 'recurring_schedule',
                    relatedEntityId: schedule.id
                  });
                  if (failNotif) spaceNotifications.push(failNotif);
                }
              }

              // Advance strictly past targetWibDate so missed-cron gaps do not leave nextRunDate stale
              let nextRun = computeNextRunDateWib({
                frequency: schedule.frequency as RecurringFrequency,
                currentRunDate: schedule.nextRunDate,
                dayOfWeek: schedule.dayOfWeek,
                dayOfMonth: schedule.dayOfMonth,
                monthOfYear: schedule.monthOfYear,
                endDate: schedule.endDate
              });
              while (nextRun !== null && nextRun <= targetWibDate) {
                nextRun = computeNextRunDateWib({
                  frequency: schedule.frequency as RecurringFrequency,
                  currentRunDate: nextRun,
                  dayOfWeek: schedule.dayOfWeek,
                  dayOfMonth: schedule.dayOfMonth,
                  monthOfYear: schedule.monthOfYear,
                  endDate: schedule.endDate
                });
              }

              await this.repo.advanceScheduleAfterRun(tx, schedule.id, {
                lastRunDate: schedule.nextRunDate,
                nextRunDate: nextRun,
                now
              });
            }

            // 4. Broadcast due-date debt/loan reminders once per day
            const reminderDone = await this.repo.hasCompletedSpaceJob(
              tx,
              space.id,
              'daily_due_debt_reminder',
              targetWibDate
            );
            if (!reminderDone) {
              const dueContracts = await this.repo.listDueContractsForDate(tx, space.id, targetWibDate);
              for (const c of dueContracts) {
                const notif = await insertSpaceNotificationInTx(tx, {
                  spaceId: space.id,
                  eventType: 'DEBT_DUE_REMINDER',
                  priority: 'high',
                  title: c.direction === 'debt' ? 'Debt payment due today' : 'Loan collection due today',
                  message: `${c.direction === 'debt' ? 'Debt to' : 'Loan from'} ${c.partyName} (IDR ${Number(c.remainingBalance)}) is due on ${targetWibDate}.`,
                  relatedEntityType: 'debt_loan_contract',
                  relatedEntityId: c.contractId
                });
                if (notif) spaceNotifications.push(notif);
              }
              await this.repo.markSpaceJobCompleted(tx, space.id, 'daily_due_debt_reminder', targetWibDate);
            }
          });

          batchNotifications.push(...spaceNotifications);
          spacesSucceeded += 1;
        } catch (err) {
          spacesFailed += 1;
          const msg = err instanceof Error ? err.message : 'Unknown error';
          errorMessages.push(`${space.id}: ${msg}`);
          logger.error({ spaceId: space.id, error: msg }, 'daily-wib space failure');
        }
      }
    } finally {
      const status = spacesFailed === 0 ? 'succeeded' : spacesSucceeded > 0 ? 'partial_failed' : 'failed';
      await this.repo.finishJobRunLog(db, runLogId, {
        status,
        spacesProcessed,
        spacesSucceeded,
        spacesFailed,
        errorSummary: errorMessages.length > 0 ? errorMessages.join('; ') : null,
        finishedAt: this.clock()
      });
    }

    if (batchNotifications.length > 0) {
      await Promise.allSettled(batchNotifications.map((notif) => dispatchFcmBestEffort(db, notif)));
    }

    return {
      targetWibDate,
      skipped: false,
      spacesProcessed,
      spacesSucceeded,
      spacesFailed,
      nextCursorSpaceId
    };
  }
}
