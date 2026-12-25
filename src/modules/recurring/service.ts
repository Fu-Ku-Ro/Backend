import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { executeRecurringScheduleInTx } from '../../shared/domain/recurringExecutor';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import { hasValidDanaSisaNote } from '../../shared/money/idr';
import { dispatchFcmBestEffort } from '../../shared/notifications/dispatcher';
import {
  advanceRunDateToAtLeastWib,
  computeInitialNextRunDateWib,
  RecurringFrequency
} from '../../shared/time/recurring';
import { toWibDateString } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { BudgetingRepository } from '../budgeting/repository';
import { TransactionsRepository } from '../transactions/repository';
import { TransactionDto } from '../transactions/service';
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
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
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

    const todayWib = toWibDateString();
    let initialNextRunDate = cadence.nextRunDate;
    if (body.purpose === 'rule_income' && initialNextRunDate < todayWib) {
      const advanced = advanceRunDateToAtLeastWib({
        frequency: 'monthly',
        currentRunDate: initialNextRunDate,
        minDate: todayWib,
        inclusive: true,
        dayOfMonth: 1,
        endDate: body.endDate ?? null
      });
      if (!advanced) {
        throw new AppError(
          ErrorCodes.RECURRING_INVALID_SCHEDULE,
          400,
          'rule_income schedule has no upcoming Day-1 occurrence before endDate'
        );
      }
      initialNextRunDate = advanced;
    }

    const db = await this.dbProvider();
    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });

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
          400,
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
        nextRunDate: initialNextRunDate,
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
    actor: AuthUser,
    scheduleId: string,
    body: UpdateRecurringScheduleBody
  ): Promise<RecurringScheduleDto> {
    const db = await this.dbProvider();
    const now = new Date();

    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });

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
      if (category.type !== existing.type) {
        throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 400, 'Category type does not match schedule type');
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

      if ((nextCategoryId !== existing.categoryId || nextStatus === 'active') && category.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Target category is archived');
      }
      if (existing.purpose === 'fixed_expense' && category.isSystem && !hasValidDanaSisaNote(nextNote)) {
        throw new AppError(
          ErrorCodes.DANA_SISA_NOTE_REQUIRED,
          400,
          '"Dana Sisa" schedules require a descriptive note with at least 3 non-whitespace characters'
        );
      }

      const scheduleWindowChanged =
        body.dayOfWeek !== undefined ||
        body.dayOfMonth !== undefined ||
        body.monthOfYear !== undefined ||
        body.endDate !== undefined ||
        (body.status === 'active' && existing.status === 'paused');

      if (scheduleWindowChanged) {
        const anchorDate = existing.lastRunDate ?? validatedCadence.nextRunDate;
        const candidate = advanceRunDateToAtLeastWib({
          frequency: existing.frequency as RecurringFrequency,
          currentRunDate: anchorDate,
          minDate: todayWib,
          inclusive: existing.lastRunDate === null,
          dayOfWeek: validatedCadence.dayOfWeek,
          dayOfMonth: validatedCadence.dayOfMonth,
          monthOfYear: validatedCadence.monthOfYear,
          endDate: nextEndDate
        });

        if (candidate === null) {
          nextStatus = 'paused';
        } else {
          nextRunDate = candidate;
        }
      }

      const updated = await this.repo.updateSchedule(tx, spaceContext.spaceId, existing.id, {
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

  async deleteSchedule(
    spaceContext: SpaceContext,
    actor: AuthUser,
    scheduleId: string
  ): Promise<{ deleted: true; id: string }> {
    const db = await this.dbProvider();
    const now = new Date();

    return db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });

      const existing = await this.repo.findScheduleByIdInSpace(tx, spaceContext.spaceId, scheduleId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Recurring schedule not found');
      }

      await this.repo.softDeleteSchedule(tx, spaceContext.spaceId, existing.id, now);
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

    const { result, notifications } = await db.transaction(async (tx) => {
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      await this.spaceGuard.assertMonthNotSealed(tx, spaceContext.spaceId, yearMonth);

      const log = await this.repo.lockExecutionLogByIdInSpace(tx, spaceContext.spaceId, logId);
      if (!log) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Recurring execution log not found');
      }
      if (log.status !== 'failed') {
        throw new AppError(ErrorCodes.RECURRING_RETRY_NOT_FAILED, 409, 'Only failed recurring logs can be retried');
      }

      const schedule = await this.repo.findScheduleByIdIncludingDeleted(tx, spaceContext.spaceId, log.schedule_id);
      if (!schedule) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Parent recurring schedule not found');
      }

      const executed = await executeRecurringScheduleInTx(tx, {
        schedule,
        occurredDate,
        actorUserId: actor.id,
        now,
        walletsRepo: this.walletsRepo,
        budgetingRepo: this.budgetingRepo,
        txRepo: this.txRepo
      });

      const updatedLog = await this.repo.markLogManuallyRetried(
        tx,
        spaceContext.spaceId,
        log.id,
        executed.transactionDto.id,
        actor.id,
        now
      );

      return {
        result: {
          log: toExecutionLogDto(updatedLog),
          transaction: executed.transactionDto
        },
        notifications: executed.notifications
      };
    });

    for (const notif of notifications) {
      await dispatchFcmBestEffort(db, notif);
    }
    return result;
  }
}
