import { describe, expect, it, vi } from 'vitest';
import { AiParserProvider } from '../../src/config/gemini';
import { AppDb } from '../../src/db';
import { AiIntakeRepository } from '../../src/modules/ai-intake/repository';
import { AiIntakeService } from '../../src/modules/ai-intake/service';
import { AssetsRepository } from '../../src/modules/assets/repository';
import { AssetsService } from '../../src/modules/assets/service';
import { BudgetingRepository } from '../../src/modules/budgeting/repository';
import { DebtsRepository } from '../../src/modules/debts/repository';
import { DebtsService } from '../../src/modules/debts/service';
import { InternalJobsRepository } from '../../src/modules/internal-jobs/repository';
import { InternalJobsService } from '../../src/modules/internal-jobs/service';
import { SummariesRepository } from '../../src/modules/summaries/repository';
import { SummariesService } from '../../src/modules/summaries/service';
import { TransactionsRepository } from '../../src/modules/transactions/repository';
import { TransactionsService } from '../../src/modules/transactions/service';
import { WalletsRepository } from '../../src/modules/wallets/repository';
import { SpaceGuardExecutor } from '../../src/shared/domain/spaceGuards';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { toWibDateString, toWibYearMonth } from '../../src/shared/time/wib';

function makeSpaceGuard(role: 'owner' | 'member' = 'owner'): SpaceGuardExecutor {
  return {
    verifyLiveSpaceAccess: vi.fn(async (_tx, spaceId, _actorId, opts) => {
      if (opts?.requireOwner && role !== 'owner') {
        throw new AppError(ErrorCodes.OWNER_ROLE_REQUIRED, 403, 'Owner required');
      }
      return { spaceId, role, status: 'active' as const, ownerTier: 'pro' as const };
    }),
    isMonthSealed: vi.fn().mockResolvedValue(false),
    assertMonthNotSealed: vi.fn().mockResolvedValue(undefined)
  };
}

const SPACE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const WALLET_ID = '44444444-4444-4444-8444-444444444444';
const RDN_WALLET_ID = '55555555-5555-4555-8555-555555555555';
const EXP_CAT_ID = '66666666-6666-4666-8666-666666666666';
const DANA_SISA_ID = '77777777-7777-4777-8777-777777777777';
const PARTY_ID = '88888888-8888-4888-8888-888888888888';
const HOLDING_ID = '99999999-9999-4999-8999-999999999999';

const OWNER_SPACE = { spaceId: SPACE_ID, role: 'owner' as const, status: 'active' as const, ownerTier: 'pro' as const };
const MEMBER_SPACE = {
  spaceId: SPACE_ID,
  role: 'member' as const,
  status: 'active' as const,
  ownerTier: 'pro' as const
};
const OWNER_USER = { id: OWNER_ID, email: 'owner@example.com' };
const MEMBER_USER = { id: MEMBER_ID, email: 'member@example.com' };

function createFakeDb(): AppDb {
  const tx: Record<string, unknown> = {
    execute: vi.fn().mockResolvedValue([]),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        innerJoin: vi.fn(() => ({
          where: vi.fn().mockResolvedValue([])
        })),
        where: vi.fn().mockResolvedValue([])
      }))
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: vi.fn().mockResolvedValue([])
      }))
    }))
  };
  tx.transaction = vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx));

  return {
    transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx)),
    select: tx.select
  } as unknown as AppDb;
}

describe('Milestone 5 domain invariants', () => {
  it('DebtsService settles oldest-first FIFO, rejects overpayment, and restricts borrow/loan_repayment to Owner', async () => {
    const todayWib = toWibDateString();
    const currentMonth = toWibYearMonth();

    const debtsRepo = {
      findPartyByIdInSpace: vi.fn().mockResolvedValue({ id: PARTY_ID, spaceId: SPACE_ID, name: 'Budi' }),
      lockActiveContractsFifo: vi.fn().mockResolvedValue([
        {
          id: 'c-1',
          remaining_balance: 100000,
          created_at: new Date('2026-11-01T00:00:00Z')
        },
        {
          id: 'c-2',
          remaining_balance: 200000,
          created_at: new Date('2026-11-10T00:00:00Z')
        }
      ]),
      updateContractSettlement: vi.fn().mockResolvedValue(undefined),
      insertEvent: vi.fn().mockResolvedValue({
        id: 'evt-1',
        partyId: PARTY_ID,
        kind: 'debt_repayment',
        walletId: WALLET_ID,
        expenseCategoryId: EXP_CAT_ID,
        amount: 150000,
        occurredDate: todayWib,
        occurredAt: new Date(),
        yearMonth: currentMonth,
        note: 'Cicilan FIFO',
        createdBy: OWNER_ID,
        createdAt: new Date()
      }),
      insertEventAllocations: vi.fn().mockResolvedValue(undefined)
    } as unknown as DebtsRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn().mockResolvedValue([
        {
          id: WALLET_ID,
          space_id: SPACE_ID,
          name: 'BCA',
          type: 'bank',
          is_default: false,
          balance: 500000,
          status: 'active'
        }
      ]),
      updateWalletBalance: vi.fn().mockResolvedValue(undefined)
    } as unknown as WalletsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findCategoriesByIdsInSpace: vi
        .fn()
        .mockResolvedValue([{ id: EXP_CAT_ID, name: 'Debt', type: 'expense', status: 'active', isSystem: false }]),
      ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
        {
          id: 'b-1',
          space_id: SPACE_ID,
          category_id: EXP_CAT_ID,
          year_month: currentMonth,
          opening_balance: 0,
          allocated_amount: 500000,
          rollover_in_amount: 0,
          spent_amount: 0,
          remaining_balance: 500000,
          warning_notified: false
        }
      ]),
      updateMonthlyBudgetRow: vi.fn().mockResolvedValue(undefined)
    } as unknown as BudgetingRepository;

    const txRepo = {
      hasMemberCategoryPermission: vi.fn().mockResolvedValue(true)
    } as unknown as TransactionsRepository;

    const service = new DebtsService(
      debtsRepo,
      walletsRepo,
      budgetRepo,
      txRepo,
      async () => createFakeDb(),
      makeSpaceGuard('member')
    );

    // Member cannot record borrow
    await expect(
      service.createEvent(MEMBER_SPACE, MEMBER_USER, {
        partyId: PARTY_ID,
        kind: 'borrow',
        walletId: WALLET_ID,
        expenseCategoryId: EXP_CAT_ID,
        amount: 50000,
        occurredDate: todayWib,
        dueDate: null,
        note: 'Pinjam'
      })
    ).rejects.toMatchObject({ code: ErrorCodes.OWNER_ROLE_REQUIRED });

    const ownerService = new DebtsService(
      debtsRepo,
      walletsRepo,
      budgetRepo,
      txRepo,
      async () => createFakeDb(),
      makeSpaceGuard('owner')
    );

    // Overpayment rejected
    await expect(
      ownerService.createEvent(OWNER_SPACE, OWNER_USER, {
        partyId: PARTY_ID,
        kind: 'debt_repayment',
        walletId: WALLET_ID,
        expenseCategoryId: EXP_CAT_ID,
        amount: 350000,
        occurredDate: todayWib,
        dueDate: null,
        note: 'Overpay'
      })
    ).rejects.toMatchObject({ code: ErrorCodes.DEBT_OVERPAYMENT_REJECTED });

    // FIFO repayment across 2 contracts
    const repaid = await ownerService.createEvent(OWNER_SPACE, OWNER_USER, {
      partyId: PARTY_ID,
      kind: 'debt_repayment',
      walletId: WALLET_ID,
      expenseCategoryId: EXP_CAT_ID,
      amount: 150000,
      occurredDate: todayWib,
      dueDate: null,
      note: 'Cicilan FIFO'
    });

    expect(repaid.allocations).toEqual([
      { contractId: 'c-1', appliedAmount: 100000 },
      { contractId: 'c-2', appliedAmount: 50000 }
    ]);
    expect(debtsRepo.updateContractSettlement).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      SPACE_ID,
      'c-1',
      0,
      true,
      expect.any(Date)
    );
    expect(debtsRepo.updateContractSettlement).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      SPACE_ID,
      'c-2',
      150000,
      false,
      expect.any(Date)
    );
  });

  it('AssetsService enforces RDN wallets, prevents overselling, and scales average cost basis on partial sell', async () => {
    const todayWib = toWibDateString();
    const currentMonth = toWibYearMonth();

    const assetsRepo = {
      findHoldingByIdInSpace: vi.fn().mockResolvedValue({
        id: HOLDING_ID,
        rdnWalletId: RDN_WALLET_ID
      }),
      lockHoldingByIdInSpace: vi.fn().mockResolvedValue({
        id: HOLDING_ID,
        space_id: SPACE_ID,
        rdn_wallet_id: RDN_WALLET_ID,
        asset_type: 'stock',
        symbol: 'BBCA',
        name: 'Bank Central Asia',
        quantity: '100.00000000',
        total_cost_basis: 1000000
      }),
      updateHoldingState: vi.fn().mockResolvedValue({
        id: HOLDING_ID,
        rdnWalletId: RDN_WALLET_ID,
        assetType: 'stock',
        symbol: 'BBCA',
        name: 'Bank Central Asia',
        quantity: '70.00000000',
        totalCostBasis: 700000
      }),
      insertTrade: vi.fn().mockResolvedValue({
        id: 'trade-1',
        holdingId: HOLDING_ID,
        rdnWalletId: RDN_WALLET_ID,
        side: 'sell',
        expenseCategoryId: null,
        quantityDelta: '30.00000000',
        totalAmount: 420000,
        costBasisRemoved: 300000,
        occurredDate: todayWib,
        occurredAt: new Date(),
        yearMonth: currentMonth,
        note: 'Partial profit take',
        createdBy: OWNER_ID,
        createdAt: new Date()
      })
    } as unknown as AssetsRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn().mockResolvedValue([
        {
          id: RDN_WALLET_ID,
          space_id: SPACE_ID,
          name: 'RDN BCA',
          type: 'rdn',
          is_default: false,
          balance: 200000,
          status: 'active'
        }
      ]),
      updateWalletBalance: vi.fn().mockResolvedValue(undefined)
    } as unknown as WalletsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined)
    } as unknown as BudgetingRepository;

    const service = new AssetsService(
      assetsRepo,
      walletsRepo,
      budgetRepo,
      async () => createFakeDb(),
      makeSpaceGuard('owner')
    );

    // Oversell rejected
    await expect(
      service.createTrade(OWNER_SPACE, OWNER_USER, {
        side: 'sell',
        holdingId: HOLDING_ID,
        quantity: '150',
        totalAmount: 1500000,
        occurredDate: todayWib
      })
    ).rejects.toMatchObject({ code: ErrorCodes.ASSET_OVERSELL_REJECTED });

    // Partial sell 30 of 100 -> removes 300,000 cost basis & credits RDN wallet without touching budgets
    const sold = await service.createTrade(OWNER_SPACE, OWNER_USER, {
      side: 'sell',
      holdingId: HOLDING_ID,
      quantity: '30',
      totalAmount: 420000,
      occurredDate: todayWib,
      note: 'Partial profit take'
    });

    expect(sold.trade.costBasisRemoved).toBe(300000);
    expect(sold.holding.quantity).toBe('70.00000000');
    expect(sold.holding.totalCostBasis).toBe(700000);
    expect(walletsRepo.updateWalletBalance).toHaveBeenCalledWith(
      expect.anything(),
      RDN_WALLET_ID,
      620000,
      expect.any(Date)
    );
  });

  it('SummariesService returns snapshot for closed months and live aggregation for open month', async () => {
    const repo = {
      findSnapshotByMonth: vi.fn().mockImplementation(async (_db, _spaceId, yearMonth: string) =>
        yearMonth === '2025-10'
          ? {
              yearMonth: '2025-10',
              totalRegularIncome: 8000000,
              totalRegularExpense: 3000000,
              totalAssetPurchases: 500000,
              totalAssetSales: 0,
              totalBorrowed: 0,
              totalDebtRepaid: 0,
              totalLent: 0,
              totalLoanCollected: 0,
              danaSisaOpening: 100000,
              danaSisaInflows: 50000,
              danaSisaSpent: 0,
              danaSisaRolloverIn: 200000,
              danaSisaClosing: 350000,
              danaSisaUsagePct: '0.00',
              categoryBreakdown: [{ categoryId: EXP_CAT_ID, categoryName: 'Food', totalExpense: 3000000 }]
            }
          : null
      ),
      computeMonthlySummaryLive: vi.fn().mockResolvedValue({
        yearMonth: toWibYearMonth(),
        source: 'live',
        totalRegularIncome: 1000000,
        totalRegularExpense: 250000,
        netRegularCashflow: 750000,
        totalAssetPurchases: 0,
        totalAssetSales: 0,
        debtLoanFlows: { totalBorrowed: 0, totalDebtRepaid: 0, totalLent: 0, totalLoanCollected: 0 },
        danaSisa: { openingBalance: 0, inflows: 0, spent: 0, rolloverIn: 0, closingBalance: 0, usagePct: 0 },
        categoryBreakdown: []
      })
    } as unknown as SummariesRepository;

    const service = new SummariesService(repo, async () => createFakeDb());

    const snap = await service.getMonthlySummary(OWNER_SPACE, '2025-10');
    expect(snap.source).toBe('snapshot');
    expect(snap.netRegularCashflow).toBe(5000000);

    const live = await service.getMonthlySummary(OWNER_SPACE, toWibYearMonth());
    expect(live.source).toBe('live');
  });

  it('AiIntakeService enforces rate limits, rejects unsupported/ambiguous inputs, and commits ai_chat expense', async () => {
    const aiRepo = {
      reserveIngestionSlot: vi.fn().mockResolvedValue('log-1'),
      finalizeIngestionLog: vi.fn().mockResolvedValue(undefined),
      loadSpaceContextCatalog: vi.fn().mockResolvedValue({
        wallets: [{ id: WALLET_ID, name: 'BCA', type: 'bank', status: 'active', isDefault: true }],
        expenseCategories: [{ id: EXP_CAT_ID, name: 'Jajan', isSystem: false, permitted: true }],
        debtParties: []
      }),
      findCommittedIdempotencyLog: vi.fn().mockResolvedValue(null)
    } as unknown as AiIntakeRepository;

    const txService = {
      createTransaction: vi.fn().mockResolvedValue({
        id: 'tx-ai-1',
        type: 'expense',
        walletId: WALLET_ID,
        categoryId: EXP_CAT_ID,
        amount: 35000,
        source: 'ai_chat'
      })
    } as unknown as TransactionsService;

    const debtsService = {
      createEvent: vi.fn()
    } as unknown as DebtsService;

    const unsupportedParser: AiParserProvider = vi.fn().mockResolvedValue({
      status: 'unsupported',
      reason: 'Transfers not supported'
    });

    const unsupportedService = new AiIntakeService(aiRepo, txService, debtsService, unsupportedParser, async () =>
      createFakeDb()
    );
    await expect(
      unsupportedService.ingest(OWNER_SPACE, OWNER_USER, {
        text: 'Transfer 500rb dari BCA ke Mandiri',
        sourceChannel: 'telegram',
        mode: 'preview'
      })
    ).rejects.toMatchObject({ code: ErrorCodes.AI_OPERATION_NOT_SUPPORTED });

    // Rate limit 20/min check
    (aiRepo.reserveIngestionSlot as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AppError(ErrorCodes.RATE_LIMIT_EXCEEDED, 429, 'Rate limit exceeded')
    );
    await expect(
      unsupportedService.ingest(OWNER_SPACE, OWNER_USER, {
        text: 'Beli kopi 35rb',
        sourceChannel: 'telegram',
        mode: 'preview'
      })
    ).rejects.toMatchObject({ code: ErrorCodes.RATE_LIMIT_EXCEEDED });

    // Supported expense commit
    const expenseParser: AiParserProvider = vi.fn().mockResolvedValue({
      status: 'supported',
      operation: 'expense',
      amount: 35000,
      walletId: WALLET_ID,
      categoryId: EXP_CAT_ID,
      partyId: null,
      occurredDate: toWibDateString(),
      dueDate: null,
      note: 'Beli kopi'
    });
    const commitService = new AiIntakeService(aiRepo, txService, debtsService, expenseParser, async () =>
      createFakeDb()
    );

    const committed = await commitService.ingest(OWNER_SPACE, OWNER_USER, {
      text: 'Beli kopi 35rb pakai BCA kategori Jajan',
      sourceChannel: 'telegram',
      mode: 'commit',
      idempotencyKey: 'tg:102938:5512'
    });

    expect(committed.statusCode).toBe(201);
    expect(txService.createTransaction).toHaveBeenCalledWith(
      OWNER_SPACE,
      OWNER_USER,
      expect.objectContaining({ amount: 35000, walletId: WALLET_ID, categoryId: EXP_CAT_ID }),
      'ai_chat',
      expect.any(Function)
    );
  });

  it('AiIntakeService rejects Member selecting an unpermitted category with 403 CATEGORY_PERMISSION_DENIED', async () => {
    const aiRepo = {
      reserveIngestionSlot: vi.fn().mockResolvedValue('log-perm-1'),
      finalizeIngestionLog: vi.fn().mockResolvedValue(undefined),
      loadSpaceContextCatalog: vi.fn().mockResolvedValue({
        wallets: [{ id: WALLET_ID, name: 'BCA', type: 'bank', status: 'active', isDefault: true }],
        expenseCategories: [{ id: EXP_CAT_ID, name: 'Secret', isSystem: false, permitted: false }],
        debtParties: []
      }),
      findCommittedIdempotencyLog: vi.fn().mockResolvedValue(null)
    } as unknown as AiIntakeRepository;

    const parser: AiParserProvider = vi.fn().mockResolvedValue({
      status: 'supported',
      operation: 'expense',
      amount: 50000,
      walletId: WALLET_ID,
      categoryId: EXP_CAT_ID,
      partyId: null,
      occurredDate: toWibDateString(),
      dueDate: null,
      note: 'Secret expense'
    });

    const service = new AiIntakeService(
      aiRepo,
      { createTransaction: vi.fn() } as unknown as TransactionsService,
      { createEvent: vi.fn() } as unknown as DebtsService,
      parser,
      async () => createFakeDb()
    );

    await expect(
      service.ingest(MEMBER_SPACE, MEMBER_USER, {
        text: 'Secret expense 50rb',
        sourceChannel: 'telegram',
        mode: 'preview'
      })
    ).rejects.toMatchObject({ statusCode: 403, code: ErrorCodes.CATEGORY_PERMISSION_DENIED });

    expect(aiRepo.finalizeIngestionLog).toHaveBeenCalledWith(
      expect.anything(),
      'log-perm-1',
      expect.objectContaining({ status: 'rejected', errorCode: ErrorCodes.CATEGORY_PERMISSION_DENIED })
    );
  });

  it('InternalJobsService skips month-end-reset on non-last WIB day and executes month-end-reset idempotently on last day', async () => {
    const jobsRepo = {
      insertJobRunLog: vi.fn().mockResolvedValue(1),
      finishJobRunLog: vi.fn().mockResolvedValue(undefined),
      listSpacesBatch: vi.fn().mockResolvedValue({ spaces: [{ id: SPACE_ID }], hasMore: false }),
      hasCompletedSpaceJob: vi.fn().mockResolvedValue(false),
      markSpaceJobCompleted: vi.fn().mockResolvedValue(undefined),
      listMonthlyBudgetsForReset: vi
        .fn()
        .mockResolvedValue([{ id: 'b-food', categoryId: EXP_CAT_ID, isSystem: false, remainingBalance: 250000 }]),
      zeroRegularRemainingBudgetsBulk: vi.fn().mockResolvedValue(undefined),
      creditDanaSisaRollover: vi.fn().mockResolvedValue(undefined),
      propagateRolloverToSubsequentDanaSisaMonths: vi.fn().mockResolvedValue(undefined)
    } as unknown as InternalJobsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findDanaSisaCategory: vi.fn().mockResolvedValue({ id: DANA_SISA_ID }),
      ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([{ id: 'b-ds', category_id: DANA_SISA_ID }])
    } as unknown as BudgetingRepository;

    const summariesRepo = {
      computeMonthlySummaryLive: vi.fn().mockResolvedValue({
        yearMonth: '2026-11',
        source: 'live',
        totalRegularIncome: 1000000,
        totalRegularExpense: 250000,
        netRegularCashflow: 750000,
        totalAssetPurchases: 0,
        totalAssetSales: 0,
        debtLoanFlows: { totalBorrowed: 0, totalDebtRepaid: 0, totalLent: 0, totalLoanCollected: 0 },
        danaSisa: { openingBalance: 0, inflows: 0, spent: 0, rolloverIn: 250000, closingBalance: 250000, usagePct: 0 },
        categoryBreakdown: []
      }),
      upsertMonthlySummarySnapshot: vi.fn().mockResolvedValue(undefined)
    } as unknown as SummariesRepository;

    const nonLastDayClock = () => new Date('2026-11-15T10:00:00.000Z');
    const skipService = new InternalJobsService(
      jobsRepo,
      budgetRepo,
      {} as WalletsRepository,
      {} as TransactionsRepository,
      summariesRepo,
      async () => createFakeDb(),
      nonLastDayClock
    );

    const skipped = await skipService.runMonthEndReset({});
    expect(skipped.skipped).toBe(true);
    expect(skipped.reason).toBe('NOT_LAST_DAY_OF_WIB_MONTH');

    const lastDayClock = () => new Date('2026-11-30T16:59:00.000Z'); // 23:59 WIB
    const runService = new InternalJobsService(
      jobsRepo,
      budgetRepo,
      {} as WalletsRepository,
      {} as TransactionsRepository,
      summariesRepo,
      async () => createFakeDb(),
      lastDayClock
    );

    const executed = await runService.runMonthEndReset({});
    expect(executed.skipped).toBe(false);
    expect(executed.spacesSucceeded).toBe(1);
    expect(jobsRepo.zeroRegularRemainingBudgetsBulk).toHaveBeenCalledWith(
      expect.anything(),
      SPACE_ID,
      '2026-11',
      DANA_SISA_ID,
      expect.any(Date)
    );
    expect(jobsRepo.creditDanaSisaRollover).toHaveBeenCalledWith(expect.anything(), 'b-ds', 250000, expect.any(Date));
    expect(jobsRepo.propagateRolloverToSubsequentDanaSisaMonths).toHaveBeenCalledWith(
      expect.anything(),
      SPACE_ID,
      DANA_SISA_ID,
      '2026-11',
      250000,
      expect.any(Date)
    );
    expect(summariesRepo.upsertMonthlySummarySnapshot).toHaveBeenCalledTimes(1);
    expect(jobsRepo.markSpaceJobCompleted).toHaveBeenCalledWith(
      expect.anything(),
      SPACE_ID,
      'month_end_reset',
      '2026-11'
    );
  });

  it('InternalJobsService.runDailyWib recovers missed month-end reset on Day 2, promotes rules, and isolates savepoint schedule failures', async () => {
    const day2Clock = () => new Date('2026-12-02T01:00:00.000Z'); // 08:00 WIB on 2026-12-02

    const jobsRepo = {
      insertJobRunLog: vi.fn().mockResolvedValue(2),
      finishJobRunLog: vi.fn().mockResolvedValue(undefined),
      listSpacesBatch: vi.fn().mockResolvedValue({ spaces: [{ id: SPACE_ID }], hasMore: false }),
      hasCompletedSpaceJob: vi.fn(async (_tx, _spaceId, jobName) => jobName === 'daily_due_debt_reminder'),
      markSpaceJobCompleted: vi.fn().mockResolvedValue(undefined),
      listMonthlyBudgetsForReset: vi.fn().mockResolvedValue([]),
      zeroRegularRemainingBudgetsBulk: vi.fn().mockResolvedValue(undefined),
      creditDanaSisaRollover: vi.fn().mockResolvedValue(undefined),
      propagateRolloverToSubsequentDanaSisaMonths: vi.fn().mockResolvedValue(undefined),
      promoteScheduledRuleForSpace: vi.fn().mockResolvedValue(undefined),
      listDueRecurringSchedules: vi.fn().mockResolvedValue([
        {
          id: 'sched-fail-1',
          spaceId: SPACE_ID,
          purpose: 'fixed_expense',
          type: 'expense',
          frequency: 'daily',
          walletId: WALLET_ID,
          categoryId: EXP_CAT_ID,
          amount: 50000,
          dayOfWeek: null,
          dayOfMonth: null,
          monthOfYear: null,
          startDate: '2026-11-30',
          endDate: null,
          nextRunDate: '2026-12-01',
          lastRunDate: '2026-11-30',
          status: 'active',
          note: 'Server bill',
          createdBy: OWNER_ID,
          createdAt: new Date(),
          updatedAt: new Date()
        }
      ]),
      findExecutionLogByScheduleAndDate: vi.fn().mockResolvedValue(null),
      insertExecutionLog: vi.fn().mockResolvedValue(undefined),
      advanceScheduleAfterRun: vi.fn().mockResolvedValue(undefined),
      listDueContractsForDate: vi.fn().mockResolvedValue([])
    } as unknown as InternalJobsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findDanaSisaCategory: vi.fn().mockResolvedValue(null)
    } as unknown as BudgetingRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn().mockResolvedValue([]) // triggers WALLET_BLOCKED inside savepoint
    } as unknown as WalletsRepository;

    const summariesRepo = {
      computeMonthlySummaryLive: vi.fn().mockResolvedValue({
        yearMonth: '2026-11',
        source: 'live',
        totalRegularIncome: 0,
        totalRegularExpense: 0,
        netRegularCashflow: 0,
        totalAssetPurchases: 0,
        totalAssetSales: 0,
        debtLoanFlows: { totalBorrowed: 0, totalDebtRepaid: 0, totalLent: 0, totalLoanCollected: 0 },
        danaSisa: { openingBalance: 0, inflows: 0, spent: 0, rolloverIn: 0, closingBalance: 0, usagePct: 0 },
        categoryBreakdown: []
      }),
      upsertMonthlySummarySnapshot: vi.fn().mockResolvedValue(undefined)
    } as unknown as SummariesRepository;

    const service = new InternalJobsService(
      jobsRepo,
      budgetRepo,
      walletsRepo,
      {} as TransactionsRepository,
      summariesRepo,
      async () => createFakeDb(),
      day2Clock
    );

    const res = await service.runDailyWib({});
    expect(res.spacesSucceeded).toBe(1);
    expect(res.spacesFailed).toBe(0);
    // Missed 2026-11 month-end reset recovered on Day 2
    expect(jobsRepo.markSpaceJobCompleted).toHaveBeenCalledWith(
      expect.anything(),
      SPACE_ID,
      'month_end_reset',
      '2026-11'
    );
    // Rule promoted for 2026-12
    expect(jobsRepo.promoteScheduledRuleForSpace).toHaveBeenCalledWith(
      expect.anything(),
      SPACE_ID,
      '2026-12',
      expect.any(Date)
    );
    // Savepoint caught schedule failure and logged status='failed' + advanced strictly past 2026-12-02
    expect(jobsRepo.insertExecutionLog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        scheduleId: 'sched-fail-1',
        scheduledDate: '2026-12-01',
        status: 'failed'
      })
    );
    expect(jobsRepo.advanceScheduleAfterRun).toHaveBeenCalledWith(
      expect.anything(),
      'sched-fail-1',
      expect.objectContaining({
        lastRunDate: '2026-12-01',
        nextRunDate: '2026-12-03'
      })
    );
    expect(jobsRepo.finishJobRunLog).toHaveBeenCalledWith(
      expect.anything(),
      2,
      expect.objectContaining({ status: 'succeeded', spacesSucceeded: 1, spacesFailed: 0 })
    );
  });
});
