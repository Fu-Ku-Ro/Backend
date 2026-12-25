import { and, asc, desc, eq, gt, lte, ne, sql } from 'drizzle-orm';
import {
  budgetingRules,
  categories,
  DbExecutor,
  debtLoanContracts,
  debtLoanParties,
  jobExecutionLogs,
  monthlyCategoryBudgets,
  recurringExecutionLogs,
  recurringSchedules,
  sharedSpaces,
  spaceJobIdempotency
} from '../../db';

export class InternalJobsRepository {
  async insertJobRunLog(
    db: DbExecutor,
    input: { jobName: 'month-end-reset' | 'daily-wib'; targetWibDate: string; startedAt: Date }
  ): Promise<number> {
    const [row] = await db
      .insert(jobExecutionLogs)
      .values({
        jobName: input.jobName,
        targetWibDate: input.targetWibDate,
        status: 'running',
        startedAt: input.startedAt
      })
      .returning({ id: jobExecutionLogs.id });
    return Number(row.id);
  }

  async finishJobRunLog(
    db: DbExecutor,
    logId: number,
    input: {
      status: 'succeeded' | 'partial_failed' | 'failed';
      spacesProcessed: number;
      spacesSucceeded: number;
      spacesFailed: number;
      errorSummary: string | null;
      finishedAt: Date;
    }
  ): Promise<void> {
    await db
      .update(jobExecutionLogs)
      .set({
        status: input.status,
        spacesProcessed: input.spacesProcessed,
        spacesSucceeded: input.spacesSucceeded,
        spacesFailed: input.spacesFailed,
        errorSummary: input.errorSummary,
        finishedAt: input.finishedAt
      })
      .where(eq(jobExecutionLogs.id, logId));
  }

  async listSpacesBatch(db: DbExecutor, cursorSpaceId: string | null | undefined, batchSize: number) {
    const conditions = cursorSpaceId ? [gt(sharedSpaces.id, cursorSpaceId)] : [];
    const rows = await db
      .select({ id: sharedSpaces.id, createdAt: sharedSpaces.createdAt })
      .from(sharedSpaces)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(asc(sharedSpaces.id))
      .limit(batchSize + 1);

    const hasMore = rows.length > batchSize;
    return {
      spaces: hasMore ? rows.slice(0, batchSize) : rows,
      hasMore
    };
  }

  async hasCompletedSpaceJob(
    tx: DbExecutor,
    spaceId: string,
    jobType: 'month_end_reset' | 'daily_due_debt_reminder',
    periodKey: string
  ): Promise<boolean> {
    const [row] = await tx
      .select({ periodKey: spaceJobIdempotency.periodKey })
      .from(spaceJobIdempotency)
      .where(
        and(
          eq(spaceJobIdempotency.spaceId, spaceId),
          eq(spaceJobIdempotency.jobType, jobType),
          eq(spaceJobIdempotency.periodKey, periodKey)
        )
      )
      .limit(1);
    return Boolean(row);
  }

  async markSpaceJobCompleted(
    tx: DbExecutor,
    spaceId: string,
    jobType: 'month_end_reset' | 'daily_due_debt_reminder',
    periodKey: string
  ): Promise<void> {
    await tx
      .insert(spaceJobIdempotency)
      .values({
        spaceId,
        jobType,
        periodKey
      })
      .onConflictDoNothing();
  }

  async listMonthlyBudgetsForReset(tx: DbExecutor, spaceId: string, yearMonth: string) {
    const rows = await tx.execute<{
      id: string;
      category_id: string;
      is_system: boolean;
      remaining_balance: number;
    }>(
      sql`SELECT mcb.id, mcb.category_id, c.is_system, mcb.remaining_balance
          FROM ${monthlyCategoryBudgets} mcb
          INNER JOIN ${categories} c ON c.id = mcb.category_id
          WHERE mcb.space_id = ${spaceId} AND mcb.year_month = ${yearMonth}
          ORDER BY mcb.category_id ASC
          FOR UPDATE OF mcb`
    );
    return rows.map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      isSystem: Boolean(row.is_system),
      remainingBalance: Number(row.remaining_balance)
    }));
  }

  async zeroRegularRemainingBudgetsBulk(
    tx: DbExecutor,
    spaceId: string,
    yearMonth: string,
    danaSisaCategoryId: string,
    now: Date
  ): Promise<void> {
    await tx
      .update(monthlyCategoryBudgets)
      .set({ remainingBalance: 0, updatedAt: now })
      .where(
        and(
          eq(monthlyCategoryBudgets.spaceId, spaceId),
          eq(monthlyCategoryBudgets.yearMonth, yearMonth),
          ne(monthlyCategoryBudgets.categoryId, danaSisaCategoryId),
          gt(monthlyCategoryBudgets.remainingBalance, 0)
        )
      );
  }

  async creditDanaSisaRollover(tx: DbExecutor, budgetId: string, rolloverDelta: number, now: Date): Promise<void> {
    if (rolloverDelta <= 0) return;
    await tx
      .update(monthlyCategoryBudgets)
      .set({
        rolloverInAmount: sql`${monthlyCategoryBudgets.rolloverInAmount} + ${rolloverDelta}`,
        remainingBalance: sql`${monthlyCategoryBudgets.remainingBalance} + ${rolloverDelta}`,
        updatedAt: now
      })
      .where(eq(monthlyCategoryBudgets.id, budgetId));
  }

  async propagateRolloverToSubsequentDanaSisaMonths(
    tx: DbExecutor,
    spaceId: string,
    danaSisaCategoryId: string,
    resetYearMonth: string,
    rolloverDelta: number,
    now: Date
  ): Promise<void> {
    if (rolloverDelta <= 0) return;
    await tx
      .update(monthlyCategoryBudgets)
      .set({
        openingBalance: sql`${monthlyCategoryBudgets.openingBalance} + ${rolloverDelta}`,
        remainingBalance: sql`${monthlyCategoryBudgets.remainingBalance} + ${rolloverDelta}`,
        updatedAt: now
      })
      .where(
        and(
          eq(monthlyCategoryBudgets.spaceId, spaceId),
          eq(monthlyCategoryBudgets.categoryId, danaSisaCategoryId),
          gt(monthlyCategoryBudgets.yearMonth, resetYearMonth)
        )
      );
  }

  async promoteScheduledRuleForSpace(tx: DbExecutor, spaceId: string, currentMonth: string, now: Date): Promise<void> {
    const [scheduled] = await tx
      .select()
      .from(budgetingRules)
      .where(
        and(
          eq(budgetingRules.spaceId, spaceId),
          eq(budgetingRules.status, 'scheduled'),
          lte(budgetingRules.effectiveMonth, currentMonth)
        )
      )
      .limit(1);

    if (!scheduled) return;

    await tx
      .update(budgetingRules)
      .set({ status: 'historical', retiredAt: now, updatedAt: now })
      .where(and(eq(budgetingRules.spaceId, spaceId), eq(budgetingRules.status, 'active')));

    await tx
      .update(budgetingRules)
      .set({ status: 'active', activatedAt: now, updatedAt: now })
      .where(eq(budgetingRules.id, scheduled.id));
  }

  async listDueRecurringSchedules(tx: DbExecutor, spaceId: string, targetWibDate: string) {
    // 'rule_income' DESC before 'fixed_expense' ensures Day-1 income credits fund expenses on the same run.
    return tx
      .select()
      .from(recurringSchedules)
      .where(
        and(
          eq(recurringSchedules.spaceId, spaceId),
          eq(recurringSchedules.status, 'active'),
          lte(recurringSchedules.nextRunDate, targetWibDate)
        )
      )
      .orderBy(desc(recurringSchedules.purpose), asc(recurringSchedules.createdAt), asc(recurringSchedules.id));
  }

  async findExecutionLogByScheduleAndDate(tx: DbExecutor, scheduleId: string, scheduledDate: string) {
    const [row] = await tx
      .select({ id: recurringExecutionLogs.id })
      .from(recurringExecutionLogs)
      .where(
        and(eq(recurringExecutionLogs.scheduleId, scheduleId), eq(recurringExecutionLogs.scheduledDate, scheduledDate))
      )
      .limit(1);
    return row ?? null;
  }

  async insertExecutionLog(tx: DbExecutor, values: typeof recurringExecutionLogs.$inferInsert): Promise<void> {
    await tx.insert(recurringExecutionLogs).values(values).onConflictDoNothing();
  }

  async advanceScheduleAfterRun(
    tx: DbExecutor,
    scheduleId: string,
    input: { lastRunDate: string; nextRunDate: string | null; now: Date }
  ): Promise<void> {
    await tx
      .update(recurringSchedules)
      .set({
        lastRunDate: input.lastRunDate,
        nextRunDate: input.nextRunDate ?? input.lastRunDate,
        status: input.nextRunDate ? 'active' : 'paused',
        updatedAt: input.now
      })
      .where(eq(recurringSchedules.id, scheduleId));
  }

  async listDueContractsForDate(tx: DbExecutor, spaceId: string, dueDateWib: string) {
    return tx
      .select({
        contractId: debtLoanContracts.id,
        direction: debtLoanContracts.direction,
        remainingBalance: debtLoanContracts.remainingBalance,
        partyName: debtLoanParties.name
      })
      .from(debtLoanContracts)
      .innerJoin(debtLoanParties, eq(debtLoanContracts.partyId, debtLoanParties.id))
      .where(
        and(
          eq(debtLoanContracts.spaceId, spaceId),
          eq(debtLoanContracts.status, 'active'),
          eq(debtLoanContracts.dueDate, dueDateWib),
          ne(debtLoanContracts.remainingBalance, 0)
        )
      );
  }
}
