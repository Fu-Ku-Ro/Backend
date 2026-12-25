import { and, asc, count, desc, eq, ne, sql } from 'drizzle-orm';
import { DbExecutor, recurringExecutionLogs, recurringSchedules } from '../../db';
import { ListRecurringLogsQuery, ListRecurringSchedulesQuery } from './schema';

export type LockedExecutionLogRow = {
  id: string;
  space_id: string;
  schedule_id: string;
  scheduled_date: string;
  status: 'succeeded' | 'failed' | 'manually_retried';
  transaction_id: string | null;
  failure_reason: string | null;
  executed_at: Date;
  retried_at: Date | null;
  retried_by: string | null;
};

export class RecurringRepository {
  async listSchedules(db: DbExecutor, spaceId: string, query: ListRecurringSchedulesQuery) {
    const conditions = [eq(recurringSchedules.spaceId, spaceId), ne(recurringSchedules.status, 'deleted')];
    if (query.status) {
      conditions.push(eq(recurringSchedules.status, query.status));
    }
    if (query.purpose) {
      conditions.push(eq(recurringSchedules.purpose, query.purpose));
    }

    return db
      .select()
      .from(recurringSchedules)
      .where(and(...conditions))
      .orderBy(asc(recurringSchedules.nextRunDate), desc(recurringSchedules.createdAt));
  }

  async findScheduleByIdInSpace(db: DbExecutor, spaceId: string, scheduleId: string) {
    const [row] = await db
      .select()
      .from(recurringSchedules)
      .where(
        and(
          eq(recurringSchedules.id, scheduleId),
          eq(recurringSchedules.spaceId, spaceId),
          ne(recurringSchedules.status, 'deleted')
        )
      )
      .limit(1);
    return row ?? null;
  }

  async findScheduleByIdIncludingDeleted(db: DbExecutor, spaceId: string, scheduleId: string) {
    const [row] = await db
      .select()
      .from(recurringSchedules)
      .where(and(eq(recurringSchedules.id, scheduleId), eq(recurringSchedules.spaceId, spaceId)))
      .limit(1);
    return row ?? null;
  }

  async insertSchedule(tx: DbExecutor, values: typeof recurringSchedules.$inferInsert) {
    const [created] = await tx.insert(recurringSchedules).values(values).returning();
    return created;
  }

  async updateSchedule(
    tx: DbExecutor,
    spaceId: string,
    scheduleId: string,
    values: Partial<typeof recurringSchedules.$inferInsert>
  ) {
    const [updated] = await tx
      .update(recurringSchedules)
      .set(values)
      .where(and(eq(recurringSchedules.id, scheduleId), eq(recurringSchedules.spaceId, spaceId)))
      .returning();
    return updated;
  }

  async softDeleteSchedule(tx: DbExecutor, spaceId: string, scheduleId: string, now: Date): Promise<void> {
    await tx
      .update(recurringSchedules)
      .set({
        status: 'deleted',
        updatedAt: now
      })
      .where(and(eq(recurringSchedules.id, scheduleId), eq(recurringSchedules.spaceId, spaceId)));
  }

  async listLogsPaginated(db: DbExecutor, spaceId: string, query: ListRecurringLogsQuery) {
    const conditions = [eq(recurringExecutionLogs.spaceId, spaceId)];
    if (query.scheduleId) {
      conditions.push(eq(recurringExecutionLogs.scheduleId, query.scheduleId));
    }
    if (query.status) {
      conditions.push(eq(recurringExecutionLogs.status, query.status));
    }

    const whereClause = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [rows, totalRows] = await Promise.all([
      db
        .select()
        .from(recurringExecutionLogs)
        .where(whereClause)
        .orderBy(desc(recurringExecutionLogs.scheduledDate), desc(recurringExecutionLogs.executedAt))
        .limit(query.limit)
        .offset(offset),
      db.select({ total: count() }).from(recurringExecutionLogs).where(whereClause)
    ]);

    return {
      items: rows,
      totalItems: Number(totalRows[0]?.total ?? 0)
    };
  }

  async lockExecutionLogByIdInSpace(
    tx: DbExecutor,
    spaceId: string,
    logId: string
  ): Promise<LockedExecutionLogRow | null> {
    const rows = await tx.execute<LockedExecutionLogRow>(
      sql`SELECT id, space_id, schedule_id, scheduled_date, status, transaction_id, failure_reason, executed_at, retried_at, retried_by
          FROM recurring_execution_logs
          WHERE id = ${logId} AND space_id = ${spaceId}
          FOR UPDATE`
    );
    return rows[0] ?? null;
  }

  async markLogManuallyRetried(
    tx: DbExecutor,
    spaceId: string,
    logId: string,
    transactionId: string,
    retriedBy: string,
    now: Date
  ) {
    const [updated] = await tx
      .update(recurringExecutionLogs)
      .set({
        status: 'manually_retried',
        transactionId,
        failureReason: null,
        retriedAt: now,
        retriedBy
      })
      .where(and(eq(recurringExecutionLogs.id, logId), eq(recurringExecutionLogs.spaceId, spaceId)))
      .returning();
    return updated;
  }
}
