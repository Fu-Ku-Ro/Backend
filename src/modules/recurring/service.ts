import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import { allocateByBudgetingRule, hasValidDanaSisaNote, shouldTriggerBudgetWarning } from '../../shared/money/idr';
import {
  dispatchFcmBestEffort,
  insertBudgetWarningNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { computeInitialNextRunDateWib, computeNextRunDateWib, RecurringFrequency } from '../../shared/time/recurring';
import { toWibDateString } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { BudgetingRepository } from '../budgeting/repository';
import { TransactionsRepository } from '../transactions/repository';
import { toTransactionDto, TransactionDto } from '../transactions/service';
import { assertOperationalWallet, WalletsRepository } from '../wallets/repository';
import { RecurringRepository } from './repository';
import {
  CreateRecurringScheduleBody,
  ListRecurringLogsQuery,
  ListRecurringSchedulesQuery,
  UpdateRecurringScheduleBody
} from './schema';

export interface RecurringScheduleDto {
  id: string;
  purpose: 'rule_income' | 'fixed_expense';
  type: 'income' | 'expense';
  frequency: RecurringFrequency;
  walletId: string;
  categoryId: string;
  amount: number;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  startDate: string;
  endDate: string | null;
  nextRunDate: string;
  lastRunDate: string | null;
  status: 'active' | 'paused' | 'deleted';
  note: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RecurringExecutionLogDto {
  id: string;
  scheduleId: string;
  scheduledDate: string;
  status: 'succeeded' | 'failed' | 'manually_retried';
  transactionId: string | null;
  failureReason: string | null;
  executedAt: string;
  retriedAt: string | null;
  retriedBy: string | null;
}

function toScheduleDto(row: {
  id: string;
  purpose: string;
  type: string;
  frequency: string;
  walletId: string;
  categoryId: string;
  amount: number;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  startDate: string;
  endDate: string | null;
  nextRunDate: string;
  lastRunDate: string | null;
  status: string;
  note: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}): RecurringScheduleDto {
  return {
    id: row.id,
    purpose: row.purpose as RecurringScheduleDto['purpose'],
    type: row.type as RecurringScheduleDto['type'],
    frequency: row.frequency as RecurringFrequency,
    walletId: row.walletId,
    categoryId: row.categoryId,
    amount: Number(row.amount),
    dayOfWeek: row.dayOfWeek,
    dayOfMonth: row.dayOfMonth,
    monthOfYear: row.monthOfYear,
    startDate: row.startDate,
    endDate: row.endDate,
    nextRunDate: row.nextRunDate,
    lastRunDate: row.lastRunDate,
    status: row.status as RecurringScheduleDto['status'],
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

function toExecutionLogDto(row: {
  id: string;
  scheduleId: string;
  scheduledDate: string;
  status: string;
  transactionId: string | null;
  failureReason: string | null;
  executedAt: Date;
  retriedAt: Date | null;
  retriedBy: string | null;
}): RecurringExecutionLogDto {
  return {
    id: row.id,
    scheduleId: row.scheduleId,
    scheduledDate: row.scheduledDate,
    status: row.status as RecurringExecutionLogDto['status'],
    transactionId: row.transactionId,
    failureReason: row.failureReason,
    executedAt: row.executedAt.toISOString(),
    retriedAt: row.retriedAt ? row.retriedAt.toISOString() : null,
    retriedBy: row.retriedBy
  };
}

function normalizeAndValidateCadence(input: {
  purpose: 'rule_income' | 'fixed_expense';
  frequency: RecurringFrequency;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  monthOfYear?: number | null;
  startDate: string;
  endDate?: string | null;
}): {
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  nextRunDate: string;
} {
  if (input.purpose === 'rule_income') {
    if (input.frequency !== 'monthly') {
      throw new AppError(
        ErrorCodes.RECURRING_INVALID_SCHEDULE,
        400,
        'rule_income schedules must use monthly frequency'
      );
    }
    if (input.dayOfMonth !== undefined && input.dayOfMonth !== null && input.dayOfMonth !== 1) {
      throw new AppError(
        ErrorCodes.RECURRING_INVALID_SCHEDULE,
        400,
        'rule_income schedules must run on dayOfMonth = 1'
      );
    }
    if (input.dayOfWeek != null || input.monthOfYear != null) {
      throw new AppError(
        ErrorCodes.RECURRING_INVALID_SCHEDULE,
        400,
        'rule_income schedules cannot specify dayOfWeek or monthOfYear'
      );
    }
    const nextRunDate = computeInitialNextRunDateWib({
      frequency: 'monthly',
      startDate: input.startDate,
      dayOfMonth: 1,
      endDate: input.endDate ?? null
    });
    return { dayOfWeek: null, dayOfMonth: 1, monthOfYear: null, nextRunDate };
  }

  const dayOfWeek = input.frequency === 'weekly' ? (input.dayOfWeek ?? null) : null;
  const dayOfMonth = input.frequency === 'monthly' || input.frequency === 'yearly' ? (input.dayOfMonth ?? null) : null;
  const monthOfYear = input.frequency === 'yearly' ? (input.monthOfYear ?? null) : null;

  const nextRunDate = computeInitialNextRunDateWib({
    frequency: input.frequency,
    startDate: input.startDate,
    dayOfWeek,
    dayOfMonth,
    monthOfYear,
    endDate: input.endDate ?? null
  });

  return { dayOfWeek, dayOfMonth, monthOfYear, nextRunDate };
}

export class RecurringService {
  constructor(
    private readonly repo: RecurringRepository = new RecurringRepository(),
    private readonly walletsRepo: WalletsRepository = new WalletsRepository(),
    private readonly budgetingRepo: BudgetingRepository = new BudgetingRepository(),
    private readonly txRepo: TransactionsRepository = new TransactionsRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb
  ) {}

  async listSchedules(spaceContext: SpaceContext, query: ListRecurringSchedulesQuery): Promise<RecurringScheduleDto[]> {
    const db = await this.dbProvider();
    const rows = await this.repo.listSchedules(db, spaceContext.spaceId, query);
    return rows.map(toScheduleDto);
  }

  async createSchedule(
    spaceContext: SpaceContext,
    actor: AuthUser,
    body: CreateRecurringScheduleBody
  ): Promise<RecurringScheduleDto> {
    const expectedType = body.purpose === 'rule_income' ? 'income' : 'expense';
    const cadence = normalizeAndValidateCadence({
      purpose: body.purpose,
      frequency: body.frequency,
      dayOfWeek: body.dayOfWeek,
      dayOfMonth: body.dayOfMonth,
      monthOfYear: body.monthOfYear,
      startDate: body.startDate,
      endDate: body.endDate
    });

    const db = await this.dbProvider();
    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);

      const wallet = await this.walletsRepo.findByIdInSpace(tx, spaceContext.spaceId, body.walletId);
      assertOperationalWallet(wallet, 'RDN wallets cannot be used for recurring schedules');

      const [category] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
        body.categoryId
      ]);
      if (!category) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
      }
      if (category.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Category is archived');
      }
      if (category.type !== expectedType) {
        throw new AppError(
          ErrorCodes.CATEGORY_TYPE_MISMATCH,
          422,
          `Schedule purpose ${body.purpose} requires an ${expectedType} category`
        );
      }

      if (body.purpose === 'fixed_expense' && category.isSystem && !hasValidDanaSisaNote(body.note)) {
        throw new AppError(
          ErrorCodes.DANA_SISA_NOTE_REQUIRED,
          400,
          '"Dana Sisa" schedules require a descriptive note with at least 3 non-whitespace characters'
        );
      }

      const created = await this.repo.insertSchedule(tx, {
        spaceId: spaceContext.spaceId,
        purpose: body.purpose,
        type: expectedType,
        frequency: body.frequency,
        walletId: wallet.id,
        categoryId: category.id,
        amount: body.amount,
        dayOfWeek: cadence.dayOfWeek,
        dayOfMonth: cadence.dayOfMonth,
        monthOfYear: cadence.monthOfYear,
        startDate: body.startDate,
        endDate: body.endDate ?? null,
        nextRunDate: cadence.nextRunDate,
        lastRunDate: null,
        status: 'active',
        note: body.note ?? null,
        createdBy: actor.id
      });

      return toScheduleDto(created);
    });
  }

  async updateSchedule(
    spaceContext: SpaceContext,
    scheduleId: string,
    body: UpdateRecurringScheduleBody
  ): Promise<RecurringScheduleDto> {
    const db = await this.dbProvider();
    const now = new Date();

    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);

      const existing = await this.repo.findScheduleByIdInSpace(tx, spaceContext.spaceId, scheduleId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Recurring schedule not found');
      }

      const nextWalletId = body.walletId ?? existing.walletId;
      const nextCategoryId = body.categoryId ?? existing.categoryId;
      const nextNote = body.note !== undefined ? body.note : existing.note;

      const wallet = await this.walletsRepo.findByIdInSpace(tx, spaceContext.spaceId, nextWalletId);
      assertOperationalWallet(wallet, 'RDN wallets cannot be used for recurring schedules');

      const [category] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
        nextCategoryId
      ]);
      if (!category) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
      }
      if (nextCategoryId !== existing.categoryId && category.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Target category is archived');
      }
      if (category.type !== existing.type) {
        throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 422, 'Category type does not match schedule type');
      }
      if (existing.purpose === 'fixed_expense' && category.isSystem && !hasValidDanaSisaNote(nextNote)) {
        throw new AppError(
          ErrorCodes.DANA_SISA_NOTE_REQUIRED,
          400,
          '"Dana Sisa" schedules require a descriptive note with at least 3 non-whitespace characters'
        );
      }

      const nextDayOfWeek = body.dayOfWeek !== undefined ? body.dayOfWeek : existing.dayOfWeek;
      const nextDayOfMonth = body.dayOfMonth !== undefined ? body.dayOfMonth : existing.dayOfMonth;
      const nextMonthOfYear = body.monthOfYear !== undefined ? body.monthOfYear : existing.monthOfYear;
      const nextEndDate = body.endDate !== undefined ? body.endDate : existing.endDate;

      const validatedCadence = normalizeAndValidateCadence({
        purpose: existing.purpose as 'rule_income' | 'fixed_expense',
        frequency: existing.frequency as RecurringFrequency,
        dayOfWeek: nextDayOfWeek,
        dayOfMonth: nextDayOfMonth,
        monthOfYear: nextMonthOfYear,
        startDate: existing.startDate,
        endDate: nextEndDate
      });

      const todayWib = toWibDateString(now);
      let nextStatus = body.status ?? existing.status;
      let nextRunDate = existing.nextRunDate;

      const scheduleWindowChanged =
        body.dayOfWeek !== undefined ||
        body.dayOfMonth !== undefined ||
        body.monthOfYear !== undefined ||
        body.endDate !== undefined ||
        (body.status === 'active' && existing.status === 'paused');

      if (scheduleWindowChanged) {
        let candidate: string | null = existing.lastRunDate
          ? computeNextRunDateWib({
              frequency: existing.frequency as RecurringFrequency,
              currentRunDate: existing.lastRunDate,
              dayOfWeek: validatedCadence.dayOfWeek,
              dayOfMonth: validatedCadence.dayOfMonth,
              monthOfYear: validatedCadence.monthOfYear,
              endDate: nextEndDate
            })
          : validatedCadence.nextRunDate;

        while (candidate !== null && candidate < todayWib) {
          candidate = computeNextRunDateWib({
            frequency: existing.frequency as RecurringFrequency,
            currentRunDate: candidate,
            dayOfWeek: validatedCadence.dayOfWeek,
            dayOfMonth: validatedCadence.dayOfMonth,
            monthOfYear: validatedCadence.monthOfYear,
            endDate: nextEndDate
          });
        }

        if (candidate === null) {
          nextStatus = 'paused';
        } else {
          nextRunDate = candidate;
        }
      }

      const updated = await this.repo.updateSchedule(tx, existing.id, {
        amount: body.amount ?? Number(existing.amount),
        walletId: nextWalletId,
        categoryId: nextCategoryId,
        status: nextStatus,
        dayOfWeek: validatedCadence.dayOfWeek,
        dayOfMonth: validatedCadence.dayOfMonth,
        monthOfYear: validatedCadence.monthOfYear,
        endDate: nextEndDate,
        nextRunDate,
        note: nextNote,
        updatedAt: now
      });

      return toScheduleDto(updated);
    });
  }

  async deleteSchedule(spaceContext: SpaceContext, scheduleId: string): Promise<{ deleted: true; id: string }> {
    const db = await this.dbProvider();
    const now = new Date();

    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);

      const existing = await this.repo.findScheduleByIdInSpace(tx, spaceContext.spaceId, scheduleId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Recurring schedule not found');
      }

      await this.repo.softDeleteSchedule(tx, existing.id, now);
      return { deleted: true as const, id: existing.id };
    });
  }

  async listLogs(
    spaceContext: SpaceContext,
    query: ListRecurringLogsQuery
  ): Promise<{ items: RecurringExecutionLogDto[]; meta: { pagination: PaginationMeta } }> {
    const db = await this.dbProvider();
    const { items, totalItems } = await this.repo.listLogsPaginated(db, spaceContext.spaceId, query);
    return {
      items: items.map(toExecutionLogDto),
      meta: {
        pagination: buildPaginationMeta(query.page, query.limit, totalItems)
      }
    };
  }

  async retryLog(
    spaceContext: SpaceContext,
    actor: AuthUser,
    logId: string
  ): Promise<{ log: RecurringExecutionLogDto; transaction: TransactionDto }> {
    const db = await this.dbProvider();
    const now = new Date();
    const occurredDate = toWibDateString(now);
    const yearMonth = occurredDate.slice(0, 7);
    let pendingNotification: PersistedSpaceNotification | null = null;

    const result = await db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);

      const log = await this.repo.lockExecutionLogByIdInSpace(tx, spaceContext.spaceId, logId);
      if (!log) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Recurring execution log not found');
      }
      if (log.status !== 'failed') {
        throw new AppError(ErrorCodes.RECURRING_RETRY_NOT_FAILED, 409, 'Only failed recurring logs can be retried');
      }

      const schedule = await this.repo.findScheduleByIdInSpace(tx, spaceContext.spaceId, log.schedule_id);
      if (!schedule) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Parent recurring schedule not found');
      }

      const [wallet] = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [schedule.walletId]);
      assertOperationalWallet(wallet, 'RDN wallets cannot be used for recurring retries');

      const [scheduleCat] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
        schedule.categoryId
      ]);
      if (!scheduleCat) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Schedule category not found');
      }
      if (scheduleCat.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Schedule category is archived');
      }

      const amount = Number(schedule.amount);
      let createdTxDto: TransactionDto;

      if (schedule.purpose === 'fixed_expense') {
        if (wallet.balance < amount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance');
        }

        const [targetBudget] = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
          tx,
          spaceContext.spaceId,
          yearMonth,
          [schedule.categoryId]
        );
        if (targetBudget.remaining_balance < amount) {
          throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget');
        }

        const newWalletBal = wallet.balance - amount;
        const newSpent = targetBudget.spent_amount + amount;
        const newRemaining = targetBudget.remaining_balance - amount;
        const warn =
          !scheduleCat.isSystem &&
          shouldTriggerBudgetWarning(targetBudget.allocated_amount, newSpent, targetBudget.warning_notified);

        await this.walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBal, now);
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

        const createdTx = await this.txRepo.insertTransaction(tx, {
          spaceId: spaceContext.spaceId,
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
          createdBy: actor.id,
          updatedBy: null
        });

        if (warn) {
          pendingNotification = await insertBudgetWarningNotificationInTx(tx, {
            spaceId: spaceContext.spaceId,
            categoryId: scheduleCat.id,
            categoryName: scheduleCat.name,
            yearMonth,
            spentAmount: newSpent,
            allocatedAmount: targetBudget.allocated_amount
          });
        }

        createdTxDto = toTransactionDto(createdTx, {
          walletBalance: newWalletBal,
          categoryRemainingBalance: newRemaining
        });
      } else {
        // rule_income retry
        const danaSisa = await this.budgetingRepo.findDanaSisaCategory(tx, spaceContext.spaceId);
        if (!danaSisa) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'System "Dana Sisa" category not found');
        }

        const activeRule = await this.budgetingRepo.findActiveRule(tx, spaceContext.spaceId);
        const allocationRows: Array<{
          categoryId: string;
          allocationKind: 'rule' | 'rounding_remainder';
          amount: number;
        }> = [];

        if (activeRule && activeRule.incomeCategoryId === schedule.categoryId) {
          const lines = await this.budgetingRepo.listRuleLinesByRuleIds(tx, [activeRule.id]);
          const allActive = lines.every((l) => l.categoryStatus === 'active');

          if (lines.length > 0 && allActive) {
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
          allocationRows.push({
            categoryId: danaSisa.id,
            allocationKind: 'rule',
            amount
          });
        }

        const lockedBudgets = await this.budgetingRepo.ensureAndLockMonthlyBudgets(
          tx,
          spaceContext.spaceId,
          yearMonth,
          allocationRows.map((a) => a.categoryId)
        );
        const budgetByCatId = new Map(lockedBudgets.map((b) => [b.category_id, b]));

        const newWalletBal = wallet.balance + amount;
        await this.walletsRepo.updateWalletBalance(tx, wallet.id, newWalletBal, now);

        const createdTx = await this.txRepo.insertTransaction(tx, {
          spaceId: spaceContext.spaceId,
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
          createdBy: actor.id,
          updatedBy: null
        });

        await this.txRepo.insertAllocations(
          tx,
          allocationRows.map((a) => ({
            spaceId: spaceContext.spaceId,
            transactionId: createdTx.id,
            categoryId: a.categoryId,
            allocationKind: a.allocationKind,
            amount: a.amount
          }))
        );

        for (const a of allocationRows) {
          const b = budgetByCatId.get(a.categoryId)!;
          b.allocated_amount += a.amount;
          b.remaining_balance += a.amount;
        }
        for (const b of budgetByCatId.values()) {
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

        createdTxDto = toTransactionDto(createdTx, {
          walletBalance: newWalletBal,
          allocations: allocationRows
        });
      }

      const updatedLog = await this.repo.markLogManuallyRetried(tx, log.id, createdTxDto.id, actor.id, now);
      return {
        log: toExecutionLogDto(updatedLog),
        transaction: createdTxDto
      };
    });

    await dispatchFcmBestEffort(db, pendingNotification);
    return result;
  }
}
