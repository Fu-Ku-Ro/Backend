import { and, eq, ne, sql } from 'drizzle-orm';
import {
  aiIngestionLogs,
  categories,
  DbExecutor,
  debtLoanParties,
  memberCategoryPermissions,
  spaceMemberships,
  wallets
} from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';

export interface SpaceCatalogForAi {
  wallets: Array<{ id: string; name: string; type: string; status: string; isDefault: boolean }>;
  expenseCategories: Array<{ id: string; name: string; isSystem: boolean; permitted: boolean }>;
  debtParties: Array<{ id: string; name: string }>;
}

type RateLimitCountRow = {
  minute_count: number;
  day_count: number;
};

export class AiIntakeRepository {
  async findCommittedIdempotencyLog(db: DbExecutor, spaceId: string, idempotencyKey: string) {
    const [row] = await db
      .select({
        id: aiIngestionLogs.id,
        resultEntityType: aiIngestionLogs.resultEntityType,
        resultEntityId: aiIngestionLogs.resultEntityId
      })
      .from(aiIngestionLogs)
      .where(
        and(
          eq(aiIngestionLogs.spaceId, spaceId),
          eq(aiIngestionLogs.mode, 'commit'),
          eq(aiIngestionLogs.idempotencyKey, idempotencyKey),
          eq(aiIngestionLogs.status, 'committed')
        )
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Atomically locks the user row, checks 1m/24h rate limits in one query, verifies commit idempotency,
   * and inserts a provisional ai_ingestion_logs slot before calling Gemini AI.
   */
  async reserveIngestionSlot(
    db: DbExecutor,
    input: {
      spaceId: string;
      userId: string;
      sourceChannel: 'telegram' | 'web' | 'android' | 'ios' | 'external';
      mode: 'preview' | 'commit';
      idempotencyKey: string | null;
      modelName: string;
      minuteLimit: number;
      dayLimit: number;
      now: Date;
    }
  ): Promise<string> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR UPDATE`);

      const oneMinuteAgoIso = new Date(input.now.getTime() - 60_000).toISOString();
      const oneDayAgoIso = new Date(input.now.getTime() - 24 * 60 * 60_000).toISOString();

      const countRows = await tx.execute<RateLimitCountRow>(
        sql`SELECT
              count(*) FILTER (WHERE created_at >= ${oneMinuteAgoIso}::timestamptz)::int AS minute_count,
              count(*) FILTER (WHERE created_at >= ${oneDayAgoIso}::timestamptz)::int AS day_count
            FROM ai_ingestion_logs
            WHERE user_id = ${input.userId}::uuid AND created_at >= ${oneDayAgoIso}::timestamptz`
      );
      const minuteCount = Number(countRows[0]?.minute_count ?? 0);
      const dayCount = Number(countRows[0]?.day_count ?? 0);

      if (minuteCount >= input.minuteLimit || dayCount >= input.dayLimit) {
        const retryAfterSeconds = minuteCount >= input.minuteLimit ? 60 : 3600;
        throw new AppError(ErrorCodes.RATE_LIMIT_EXCEEDED, 429, 'AI intake rate limit exceeded', {
          minuteLimit: input.minuteLimit,
          dayLimit: input.dayLimit,
          retryAfterSeconds
        });
      }

      if (input.mode === 'commit' && input.idempotencyKey) {
        const existingCommit = await this.findCommittedIdempotencyLog(tx, input.spaceId, input.idempotencyKey);
        if (existingCommit) {
          throw new AppError(ErrorCodes.DUPLICATE_AI_SUBMISSION, 409, 'AI idempotencyKey has already been committed', {
            entityType: existingCommit.resultEntityType,
            entityId: existingCommit.resultEntityId
          });
        }
      }

      const [inserted] = await tx
        .insert(aiIngestionLogs)
        .values({
          spaceId: input.spaceId,
          userId: input.userId,
          sourceChannel: input.sourceChannel,
          mode: input.mode,
          idempotencyKey: null,
          status: 'rejected',
          detectedOperation: null,
          resultEntityType: null,
          resultEntityId: null,
          modelName: input.modelName,
          latencyMs: 0,
          errorCode: 'IN_PROGRESS'
        })
        .returning({ id: aiIngestionLogs.id });

      return inserted.id;
    });
  }

  async finalizeIngestionLog(
    db: DbExecutor,
    logId: string,
    values: {
      status: 'previewed' | 'committed' | 'ambiguous' | 'unsupported' | 'rejected' | 'provider_error';
      idempotencyKey?: string | null;
      detectedOperation?: string | null;
      resultEntityType?: string | null;
      resultEntityId?: string | null;
      latencyMs: number;
      errorCode?: string | null;
    }
  ): Promise<void> {
    await db
      .update(aiIngestionLogs)
      .set({
        status: values.status,
        ...(values.idempotencyKey !== undefined ? { idempotencyKey: values.idempotencyKey } : {}),
        detectedOperation: values.detectedOperation ?? null,
        resultEntityType: values.resultEntityType ?? null,
        resultEntityId: values.resultEntityId ?? null,
        latencyMs: Math.max(0, values.latencyMs),
        errorCode: values.errorCode ?? null
      })
      .where(eq(aiIngestionLogs.id, logId));
  }

  async loadSpaceContextCatalog(
    db: DbExecutor,
    spaceId: string,
    userId: string,
    role: 'owner' | 'member'
  ): Promise<SpaceCatalogForAi> {
    const [activeWallets, activeExpenseCategories, parties, permittedCatRows] = await Promise.all([
      db
        .select({
          id: wallets.id,
          name: wallets.name,
          type: wallets.type,
          status: wallets.status,
          isDefault: wallets.isDefault
        })
        .from(wallets)
        .where(and(eq(wallets.spaceId, spaceId), ne(wallets.status, 'archived'))),
      db
        .select({
          id: categories.id,
          name: categories.name,
          isSystem: categories.isSystem
        })
        .from(categories)
        .where(and(eq(categories.spaceId, spaceId), eq(categories.status, 'active'), eq(categories.type, 'expense'))),
      db
        .select({
          id: debtLoanParties.id,
          name: debtLoanParties.name
        })
        .from(debtLoanParties)
        .where(eq(debtLoanParties.spaceId, spaceId)),
      role === 'member'
        ? db
            .select({ categoryId: memberCategoryPermissions.categoryId })
            .from(memberCategoryPermissions)
            .innerJoin(spaceMemberships, eq(memberCategoryPermissions.membershipId, spaceMemberships.id))
            .where(
              and(
                eq(memberCategoryPermissions.spaceId, spaceId),
                eq(spaceMemberships.spaceId, spaceId),
                eq(spaceMemberships.userId, userId),
                eq(spaceMemberships.status, 'active')
              )
            )
        : Promise.resolve([])
    ]);

    const allowedSet = new Set(permittedCatRows.map((p) => p.categoryId));
    const expenseCategories = activeExpenseCategories.map((c) => ({
      ...c,
      permitted: role === 'owner' || allowedSet.has(c.id)
    }));

    return {
      wallets: activeWallets,
      expenseCategories,
      debtParties: parties
    };
  }
}
