import { getDb } from '../../config/db';
import {
  AiParsedIntent,
  AiParserProvider,
  createGeminiParserProvider,
  getGeminiModelName,
  SupportedAiOperation
} from '../../config/gemini';
import { AppDb } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolationOn } from '../../shared/errors/pgErrors';
import { hasValidDanaSisaNote } from '../../shared/money/idr';
import { assertDateInOpenWibMonth, isValidWibDateString, toWibDateString } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { DebtsService } from '../debts/service';
import { TransactionsService } from '../transactions/service';
import { AiIntakeRepository } from './repository';
import { AiIngestBody } from './schema';

const MINUTE_RATE_LIMIT = 20;
const DAY_RATE_LIMIT = 100;

export interface AiIngestPreviewData {
  mode: 'preview';
  operation: SupportedAiOperation;
  parsed: {
    type: SupportedAiOperation;
    walletId: string;
    walletName: string;
    categoryId: string;
    categoryName: string;
    partyId?: string;
    partyName?: string;
    amount: number;
    occurredDate: string;
    dueDate?: string | null;
    note: string | null;
  };
  warnings: string[];
}

export interface AiIngestCommitData {
  mode: 'commit';
  operation: SupportedAiOperation;
  resultEntityType: 'transaction' | 'debt_loan_event';
  resultEntityId: string;
  record: Record<string, unknown>;
}

export type AiIngestResult =
  { statusCode: 200; data: AiIngestPreviewData } | { statusCode: 201; data: AiIngestCommitData };

export class AiIntakeService {
  private readonly aiParser: AiParserProvider;

  constructor(
    private readonly repo: AiIntakeRepository = new AiIntakeRepository(),
    private readonly transactionsService: TransactionsService = new TransactionsService(),
    private readonly debtsService: DebtsService = new DebtsService(),
    aiParser?: AiParserProvider,
    private readonly dbProvider: () => Promise<AppDb> = getDb
  ) {
    this.aiParser = aiParser ?? createGeminiParserProvider();
  }

  async ingest(spaceContext: SpaceContext, actor: AuthUser, body: AiIngestBody): Promise<AiIngestResult> {
    const startedAtMs = Date.now();
    const now = new Date(startedAtMs);

    // Pre-validate caller-supplied occurredDate before burning rate-limit slots or Gemini quota
    if (body.occurredDate) {
      assertDateInOpenWibMonth(body.occurredDate, now);
    }

    const db = await this.dbProvider();
    const modelName = getGeminiModelName();

    // 1. Atomically enforce 20/min + 100/day rate limits, commit idempotency pre-check, and reserve log row
    const logId = await this.repo.reserveIngestionSlot(db, {
      spaceId: spaceContext.spaceId,
      userId: actor.id,
      sourceChannel: body.sourceChannel,
      mode: body.mode,
      idempotencyKey: body.mode === 'commit' ? (body.idempotencyKey ?? null) : null,
      modelName,
      minuteLimit: MINUTE_RATE_LIMIT,
      dayLimit: DAY_RATE_LIMIT,
      now
    });

    const finalize = async (params: {
      status: 'previewed' | 'committed' | 'ambiguous' | 'unsupported' | 'rejected' | 'provider_error';
      detectedOperation?: SupportedAiOperation | null;
      resultEntityType?: 'transaction' | 'debt_loan_event' | null;
      resultEntityId?: string | null;
      errorCode?: string | null;
    }) => {
      await this.repo.finalizeIngestionLog(db, logId, {
        ...params,
        latencyMs: Math.max(0, Date.now() - startedAtMs)
      });
    };

    // 2. Load space catalog outside transaction for Gemini disambiguation context
    const todayWib = toWibDateString(now);
    const catalog = await this.repo.loadSpaceContextCatalog(db, spaceContext.spaceId, actor.id, spaceContext.role);
    const permittedCategoriesForPrompt = catalog.expenseCategories
      .filter((c) => c.permitted)
      .map(({ id, name, isSystem }) => ({ id, name, isSystem }));

    // 3. Invoke Gemini AI strictly BEFORE opening any financial ACID DB transaction (ADR-0006)
    let parsed: AiParsedIntent;
    try {
      parsed = await this.aiParser(body.text, {
        todayWib,
        userRole: spaceContext.role,
        wallets: catalog.wallets,
        expenseCategories: permittedCategoriesForPrompt,
        debtParties: catalog.debtParties
      });
    } catch (err) {
      const code = err instanceof AppError ? err.code : ErrorCodes.AI_PROVIDER_UNAVAILABLE;
      await finalize({ status: 'provider_error', errorCode: code });
      if (err instanceof AppError) throw err;
      throw new AppError(ErrorCodes.AI_PROVIDER_UNAVAILABLE, 503, 'AI provider unavailable');
    }

    if (parsed.status === 'unsupported') {
      await finalize({ status: 'unsupported', errorCode: ErrorCodes.AI_OPERATION_NOT_SUPPORTED });
      throw new AppError(ErrorCodes.AI_OPERATION_NOT_SUPPORTED, 422, parsed.reason);
    }

    if (parsed.status === 'ambiguous') {
      await finalize({ status: 'ambiguous', errorCode: ErrorCodes.AI_AMBIGUOUS_INPUT });
      throw new AppError(ErrorCodes.AI_AMBIGUOUS_INPUT, 422, parsed.reason ?? 'AI input is ambiguous', {
        missingFields: parsed.missingFields
      });
    }

    // 4. Enforce Owner role for borrow/loan_repayment before entity completeness checks
    if ((parsed.operation === 'borrow' || parsed.operation === 'loan_repayment') && spaceContext.role !== 'owner') {
      await finalize({
        status: 'rejected',
        detectedOperation: parsed.operation,
        errorCode: ErrorCodes.OWNER_ROLE_REQUIRED
      });
      throw new AppError(ErrorCodes.OWNER_ROLE_REQUIRED, 403, `Only space Owner can record ${parsed.operation} events`);
    }

    // 5. Validate resolved entities strictly without guessing defaults
    const missingFields: string[] = [];
    if (!parsed.amount || !Number.isSafeInteger(parsed.amount) || parsed.amount <= 0) {
      missingFields.push('amount');
    }

    const wallet = parsed.walletId ? catalog.wallets.find((w) => w.id === parsed.walletId) : undefined;
    if (!wallet) {
      missingFields.push('wallet');
    }

    const category = parsed.categoryId ? catalog.expenseCategories.find((c) => c.id === parsed.categoryId) : undefined;
    if (category && !category.permitted) {
      await finalize({
        status: 'rejected',
        detectedOperation: parsed.operation,
        errorCode: ErrorCodes.CATEGORY_PERMISSION_DENIED
      });
      throw new AppError(
        ErrorCodes.CATEGORY_PERMISSION_DENIED,
        403,
        'You do not have permission for this expense category'
      );
    }
    if (!category) {
      missingFields.push('category');
    }

    const isDebtEvent = parsed.operation !== 'expense';
    const party = isDebtEvent && parsed.partyId ? catalog.debtParties.find((p) => p.id === parsed.partyId) : undefined;
    if (isDebtEvent && !party) {
      missingFields.push('party');
    }

    if (missingFields.length > 0 || !wallet || !category || !parsed.amount) {
      await finalize({
        status: 'ambiguous',
        detectedOperation: parsed.operation,
        errorCode: ErrorCodes.AI_AMBIGUOUS_INPUT
      });
      throw new AppError(ErrorCodes.AI_AMBIGUOUS_INPUT, 422, 'Required fields could not be resolved unambiguously', {
        missingFields
      });
    }

    const occurredDate = body.occurredDate ?? parsed.occurredDate ?? todayWib;
    const dueDate = parsed.dueDate && isValidWibDateString(parsed.dueDate) ? parsed.dueDate : null;
    const note = typeof parsed.note === 'string' ? parsed.note.trim().slice(0, 500) || null : null;
    const isInflow = parsed.operation === 'borrow' || parsed.operation === 'loan_repayment';

    try {
      if (wallet.status === 'blocked') {
        throw new AppError(ErrorCodes.WALLET_BLOCKED, 422, 'Target wallet is blocked due to tier limits');
      }
      if (wallet.type === 'rdn') {
        throw new AppError(
          ErrorCodes.RDN_WALLET_RESTRICTED,
          422,
          'RDN wallets cannot be used for regular expenses or debt/loan events'
        );
      }

      assertDateInOpenWibMonth(occurredDate, now);

      if (!isInflow && category.isSystem && !hasValidDanaSisaNote(note)) {
        throw new AppError(
          ErrorCodes.DANA_SISA_NOTE_REQUIRED,
          400,
          'Spending from "Dana Sisa" requires a note with at least 3 non-whitespace characters'
        );
      }
    } catch (err) {
      const code = err instanceof AppError ? err.code : ErrorCodes.VALIDATION_ERROR;
      await finalize({ status: 'rejected', detectedOperation: parsed.operation, errorCode: code });
      throw err;
    }

    if (body.mode === 'preview') {
      await finalize({ status: 'previewed', detectedOperation: parsed.operation });
      return {
        statusCode: 200,
        data: {
          mode: 'preview',
          operation: parsed.operation,
          parsed: {
            type: parsed.operation,
            walletId: wallet.id,
            walletName: wallet.name,
            categoryId: category.id,
            categoryName: category.name,
            ...(party ? { partyId: party.id, partyName: party.name } : {}),
            amount: parsed.amount,
            occurredDate,
            ...(isDebtEvent ? { dueDate } : {}),
            note
          },
          warnings: []
        }
      };
    }

    // 6. Commit transaction + idempotency key atomically inside the downstream ACID transaction
    try {
      if (parsed.operation === 'expense') {
        const created = await this.transactionsService.createTransaction(
          spaceContext,
          actor,
          {
            type: 'expense',
            walletId: wallet.id,
            categoryId: category.id,
            amount: parsed.amount,
            occurredDate,
            note,
            source: 'manual'
          },
          'ai_chat',
          async (tx, txId) => {
            await this.repo.finalizeIngestionLog(tx, logId, {
              status: 'committed',
              idempotencyKey: body.idempotencyKey ?? null,
              detectedOperation: 'expense',
              resultEntityType: 'transaction',
              resultEntityId: txId,
              latencyMs: Math.max(0, Date.now() - startedAtMs),
              errorCode: null
            });
          }
        );

        return {
          statusCode: 201,
          data: {
            mode: 'commit',
            operation: 'expense',
            resultEntityType: 'transaction',
            resultEntityId: created.id,
            record: created as unknown as Record<string, unknown>
          }
        };
      }

      const createdEvent = await this.debtsService.createEvent(
        spaceContext,
        actor,
        {
          partyId: party!.id,
          kind: parsed.operation,
          walletId: wallet.id,
          expenseCategoryId: category.id,
          amount: parsed.amount,
          occurredDate,
          dueDate,
          note
        },
        async (tx, eventId) => {
          await this.repo.finalizeIngestionLog(tx, logId, {
            status: 'committed',
            idempotencyKey: body.idempotencyKey ?? null,
            detectedOperation: parsed.operation,
            resultEntityType: 'debt_loan_event',
            resultEntityId: eventId,
            latencyMs: Math.max(0, Date.now() - startedAtMs),
            errorCode: null
          });
        }
      );

      return {
        statusCode: 201,
        data: {
          mode: 'commit',
          operation: parsed.operation,
          resultEntityType: 'debt_loan_event',
          resultEntityId: createdEvent.id,
          record: createdEvent as unknown as Record<string, unknown>
        }
      };
    } catch (err) {
      const isIdemUniqueViolation = isUniqueViolationOn(err, 'uq_ai_ingestion_commit_idempotency');
      const winning =
        body.idempotencyKey && (isIdemUniqueViolation || err instanceof AppError)
          ? await this.repo.findCommittedIdempotencyLog(db, spaceContext.spaceId, body.idempotencyKey)
          : null;

      if (isIdemUniqueViolation || winning) {
        await finalize({
          status: 'rejected',
          detectedOperation: parsed.operation,
          errorCode: ErrorCodes.DUPLICATE_AI_SUBMISSION
        });
        throw new AppError(
          ErrorCodes.DUPLICATE_AI_SUBMISSION,
          409,
          'AI idempotencyKey has already been committed',
          winning
            ? {
                entityType: winning.resultEntityType,
                entityId: winning.resultEntityId
              }
            : undefined
        );
      }
      const code = err instanceof AppError ? err.code : ErrorCodes.INTERNAL_SERVER_ERROR;
      await finalize({ status: 'rejected', detectedOperation: parsed.operation, errorCode: code });
      throw err;
    }
  }
}
