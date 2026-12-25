import { getDb } from '../../config/db';
import { AppDb, DbExecutor, recurringSchedules } from '../../db';
import { executeRecurringScheduleInTx } from '../../shared/domain/recurringExecutor';
import { logger } from '../../shared/logging/logger';
import {
  dispatchFcmBestEffort,
  insertSpaceNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { advanceRunDateToAtLeastWib, RecurringFrequency } from '../../shared/time/recurring';
import { getPreviousYearMonth, isLastDayOfWibMonth, toWibDateString, toWibYearMonth } from '../../shared/time/wib';
import { BudgetingRepository } from '../budgeting/repository';
import { SummariesRepository } from '../summaries/repository';
import { TransactionsRepository } from '../transactions/repository';
import { WalletsRepository } from '../wallets/repository';
import { InternalJobsRepository } from './repository';
import { RunInternalJobBody } from './schema';

const FCM_BATCH_CONCURRENCY = 3;

export interface InternalJobBatchResult {
  targetWibDate: string;
  skipped: boolean;
  reason?: string;
  spacesProcessed?: number;
  spacesSucceeded?: number;
  spacesFailed?: number;
  nextCursorSpaceId?: string | null;
}

async function dispatchNotificationsBounded(db: AppDb, notifications: PersistedSpaceNotification[]): Promise<void> {
  for (let i = 0; i < notifications.length; i += FCM_BATCH_CONCURRENCY) {
    const slice = notifications.slice(i, i + FCM_BATCH_CONCURRENCY);
    await Promise.allSettled(slice.map((notif) => dispatchFcmBestEffort(db, notif)));
  }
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

    const summary = await this.summariesRepo.computeMonthlySummaryLive(tx, spaceId, yearMonth, true);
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
    let fatalError: string | null = null;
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
    } catch (err) {
      fatalError = err instanceof Error ? err.message : 'Fatal batch error';
      errorMessages.push(`batch: ${fatalError}`);
      logger.error({ error: fatalError }, 'month-end-reset fatal batch failure');
      throw err;
    } finally {
      const status =
        fatalError !== null
          ? 'failed'
          : spacesFailed === 0
            ? 'succeeded'
            : spacesSucceeded > 0
              ? 'partial_failed'
              : 'failed';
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
  ): Promise<PersistedSpaceNotification[]> {
    const executed = await executeRecurringScheduleInTx(tx, {
      schedule,
      occurredDate: targetWibDate,
      actorUserId: schedule.createdBy,
      now,
      walletsRepo: this.walletsRepo,
      budgetingRepo: this.budgetingRepo,
      txRepo: this.txRepo
    });

    await this.repo.insertExecutionLog(tx, {
      spaceId: schedule.spaceId,
      scheduleId: schedule.id,
      scheduledDate: schedule.nextRunDate,
      status: 'succeeded',
      transactionId: executed.transactionDto.id,
      failureReason: null,
      executedAt: now
    });

    return executed.notifications;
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
    let fatalError: string | null = null;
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

            // 1. Safeguard missed prior month-end reset ONLY if space already existed in prevMonth
            const spaceCreatedMonth = space.createdAt ? toWibYearMonth(new Date(space.createdAt)) : prevMonth;
            if (spaceCreatedMonth <= prevMonth) {
              const resetDone = await this.repo.hasCompletedSpaceJob(tx, space.id, 'month_end_reset', prevMonth);
              if (!resetDone) {
                await this.executeMonthEndResetForSpace(tx, space.id, prevMonth, now);
              }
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
                  const savepointNotifs = await tx.transaction(async (savepoint) =>
                    this.executeDueScheduleInSavepoint(savepoint, schedule, targetWibDate, now)
                  );
                  spaceNotifications.push(...savepointNotifs);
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

              // Jump in O(1) strictly past targetWibDate to avoid unbounded while-loop CPU stalls
              const nextRun = advanceRunDateToAtLeastWib({
                frequency: schedule.frequency as RecurringFrequency,
                currentRunDate: schedule.nextRunDate,
                minDate: targetWibDate,
                inclusive: false,
                dayOfWeek: schedule.dayOfWeek,
                dayOfMonth: schedule.dayOfMonth,
                monthOfYear: schedule.monthOfYear,
                endDate: schedule.endDate
              });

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

      if (batchNotifications.length > 0) {
        await dispatchNotificationsBounded(db, batchNotifications);
      }
    } catch (err) {
      fatalError = err instanceof Error ? err.message : 'Fatal batch error';
      errorMessages.push(`batch: ${fatalError}`);
      logger.error({ error: fatalError }, 'daily-wib fatal batch failure');
      throw err;
    } finally {
      const status =
        fatalError !== null
          ? 'failed'
          : spacesFailed === 0
            ? 'succeeded'
            : spacesSucceeded > 0
              ? 'partial_failed'
              : 'failed';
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
}
