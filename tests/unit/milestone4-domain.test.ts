import { describe, expect, it, vi } from 'vitest';
import { AppDb } from '../../src/db';
import { BudgetingRepository } from '../../src/modules/budgeting/repository';
import { BudgetingService } from '../../src/modules/budgeting/service';
import { RecurringRepository } from '../../src/modules/recurring/repository';
import { RecurringService } from '../../src/modules/recurring/service';
import { TransactionsRepository } from '../../src/modules/transactions/repository';
import { TransactionsService } from '../../src/modules/transactions/service';
import { WalletsRepository } from '../../src/modules/wallets/repository';
import { SpaceGuardExecutor } from '../../src/shared/domain/spaceGuards';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { toWibDateString, toWibYearMonth } from '../../src/shared/time/wib';

const ownerSpaceGuard: SpaceGuardExecutor = {
  verifyLiveSpaceAccess: vi.fn(async (_tx, spaceId) => ({
    spaceId,
    role: 'owner' as const,
    status: 'active' as const,
    ownerTier: 'pro' as const
  })),
  isMonthSealed: vi.fn().mockResolvedValue(false),
  assertMonthNotSealed: vi.fn().mockResolvedValue(undefined)
};

const SPACE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const WALLET_ID = '33333333-3333-4333-8333-333333333333';
const EXP_CAT_ID = '44444444-4444-4444-8444-444444444444';
const DANA_SISA_ID = '55555555-5555-4555-8555-555555555555';
const INC_CAT_ID = '66666666-6666-4666-8666-666666666666';

const OWNER_SPACE = {
  spaceId: SPACE_ID,
  role: 'owner' as const,
  status: 'active' as const,
  ownerTier: 'pro' as const
};

const OWNER_USER = { id: OWNER_ID, email: 'owner@example.com' };

function createFakeDb(): AppDb {
  const tx = {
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

  return {
    transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx)),
    select: tx.select
  } as unknown as AppDb;
}

describe('Milestone 4 domain invariants in services', () => {
  it('enforces budgeting rule 100% sum and schedules next-month rule when an active rule exists', async () => {
    const repo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findCategoriesByIdsInSpace: vi.fn().mockResolvedValue([
        { id: INC_CAT_ID, name: 'Salary', type: 'income', status: 'active', isSystem: false },
        { id: EXP_CAT_ID, name: 'Needs', type: 'expense', status: 'active', isSystem: false }
      ]),
      findActiveRule: vi.fn().mockResolvedValue({ id: 'active-rule-id' }),
      findScheduledRule: vi.fn().mockResolvedValue({ id: 'old-sched-id' }),
      cancelRule: vi.fn().mockResolvedValue(undefined),
      createRuleWithLines: vi.fn().mockResolvedValue({
        id: 'new-sched-id',
        incomeCategoryId: INC_CAT_ID,
        status: 'scheduled',
        effectiveMonth: '2027-01',
        activatedAt: null,
        retiredAt: null,
        createdAt: new Date()
      })
    } as unknown as BudgetingRepository;

    const service = new BudgetingService(repo, async () => createFakeDb(), ownerSpaceGuard);

    await expect(
      service.createOrScheduleRule(OWNER_SPACE, OWNER_USER, {
        incomeCategoryId: INC_CAT_ID,
        lines: [{ expenseCategoryId: EXP_CAT_ID, percentage: 90 }]
      })
    ).rejects.toMatchObject({ code: ErrorCodes.BUDGET_RULE_SUM_INVALID });

    const scheduled = await service.createOrScheduleRule(OWNER_SPACE, OWNER_USER, {
      incomeCategoryId: INC_CAT_ID,
      lines: [{ expenseCategoryId: EXP_CAT_ID, percentage: 100 }]
    });

    expect(scheduled.status).toBe('scheduled');
    expect(repo.cancelRule).toHaveBeenCalledWith(expect.anything(), SPACE_ID, 'old-sched-id', expect.any(Date));
  });

  it('rejects Dana Sisa expense without >= 3 char note and enforces OCR duplicate rejection', async () => {
    const todayWib = toWibDateString();
    const txRepo = {
      findByOcrKey: vi.fn().mockResolvedValue(null),
      insertTransaction: vi.fn()
    } as unknown as TransactionsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findCategoriesByIdsInSpace: vi
        .fn()
        .mockResolvedValue([
          { id: DANA_SISA_ID, name: 'Dana Sisa', type: 'expense', status: 'active', isSystem: true }
        ]),
      ensureAndLockMonthlyBudgets: vi.fn()
    } as unknown as BudgetingRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn(),
      updateWalletBalance: vi.fn()
    } as unknown as WalletsRepository;

    const service = new TransactionsService(
      txRepo,
      budgetRepo,
      walletsRepo,
      async () => createFakeDb(),
      ownerSpaceGuard
    );

    await expect(
      service.createTransaction(OWNER_SPACE, OWNER_USER, {
        type: 'expense',
        walletId: WALLET_ID,
        categoryId: DANA_SISA_ID,
        amount: 25000,
        occurredDate: todayWib,
        note: ' a b ',
        source: 'manual'
      })
    ).rejects.toMatchObject({ code: ErrorCodes.DANA_SISA_NOTE_REQUIRED });

    (txRepo.findByOcrKey as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ id: 'existing-ocr-tx' });
    await expect(
      service.createTransaction(OWNER_SPACE, OWNER_USER, {
        type: 'expense',
        walletId: WALLET_ID,
        categoryId: DANA_SISA_ID,
        amount: 25000,
        occurredDate: todayWib,
        note: 'Beli obat',
        source: 'ocr',
        ocrSubmissionKey: 'scan-12345678'
      })
    ).rejects.toMatchObject({ code: ErrorCodes.DUPLICATE_OCR_SUBMISSION });
  });

  it('triggers budget 80% warning once and broadcasts in-app notification inside tx', async () => {
    const todayWib = toWibDateString();
    const currentMonth = toWibYearMonth();
    const insertedRecipients = vi.fn().mockResolvedValue(undefined);
    const tx = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            where: vi.fn().mockResolvedValue([{ userId: OWNER_ID }])
          })),
          where: vi.fn().mockResolvedValue([{ userId: OWNER_ID }])
        }))
      })),
      insert: vi.fn(() => ({
        values: vi.fn(() => ({
          returning: vi.fn().mockResolvedValue([{ id: 'notif-1' }])
        }))
      }))
    };
    // Ensure second insert (notification_recipients) supports .values(...) directly without .returning()
    let insertCount = 0;
    tx.insert = vi.fn(() => ({
      values: vi.fn(() => {
        insertCount += 1;
        if (insertCount === 1) {
          return { returning: vi.fn().mockResolvedValue([{ id: 'notif-1' }]) };
        }
        return insertedRecipients();
      })
    }));

    const db = {
      transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx))
    } as unknown as AppDb;

    const txRepo = {
      findByOcrKey: vi.fn().mockResolvedValue(null),
      insertTransaction: vi.fn().mockResolvedValue({
        id: 'tx-1',
        type: 'expense',
        walletId: WALLET_ID,
        categoryId: EXP_CAT_ID,
        amount: 200000,
        occurredDate: todayWib,
        occurredAt: new Date(),
        yearMonth: currentMonth,
        note: 'Dinner',
        source: 'manual',
        ocrSubmissionKey: null,
        recurringScheduleId: null,
        createdBy: OWNER_ID,
        updatedBy: null,
        createdAt: new Date(),
        updatedAt: new Date()
      })
    } as unknown as TransactionsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findCategoriesByIdsInSpace: vi
        .fn()
        .mockResolvedValue([{ id: EXP_CAT_ID, name: 'Food', type: 'expense', status: 'active', isSystem: false }]),
      ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
        {
          id: 'budget-1',
          space_id: SPACE_ID,
          category_id: EXP_CAT_ID,
          year_month: currentMonth,
          opening_balance: 0,
          allocated_amount: 1000000,
          rollover_in_amount: 0,
          spent_amount: 650000,
          remaining_balance: 350000,
          warning_notified: false
        }
      ]),
      updateMonthlyBudgetRow: vi.fn().mockResolvedValue(undefined)
    } as unknown as BudgetingRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn().mockResolvedValue([
        {
          id: WALLET_ID,
          space_id: SPACE_ID,
          name: 'Cash',
          type: 'cash',
          is_default: true,
          balance: 500000,
          status: 'active'
        }
      ]),
      updateWalletBalance: vi.fn().mockResolvedValue(undefined)
    } as unknown as WalletsRepository;

    const service = new TransactionsService(txRepo, budgetRepo, walletsRepo, async () => db, ownerSpaceGuard);
    const created = await service.createTransaction(OWNER_SPACE, OWNER_USER, {
      type: 'expense',
      walletId: WALLET_ID,
      categoryId: EXP_CAT_ID,
      amount: 200000,
      occurredDate: todayWib,
      note: 'Dinner',
      source: 'manual'
    });

    expect(created.walletBalance).toBe(300000);
    expect(created.categoryRemainingBalance).toBe(150000);
    expect(budgetRepo.updateMonthlyBudgetRow).toHaveBeenCalledWith(
      expect.anything(),
      SPACE_ID,
      'budget-1',
      {
        allocatedAmount: 1000000,
        spentAmount: 850000,
        remainingBalance: 150000,
        warningNotified: true
      },
      expect.any(Date)
    );
    expect(insertedRecipients).toHaveBeenCalledTimes(1);
  });

  it('rejects reversing an income transaction when wallet balance would go negative', async () => {
    const currentMonth = toWibYearMonth();
    const txRepo = {
      findByIdInSpace: vi.fn().mockResolvedValue({
        id: 'tx-inc-1',
        type: 'income',
        walletId: WALLET_ID,
        categoryId: INC_CAT_ID,
        amount: 500000,
        occurredDate: toWibDateString(),
        occurredAt: new Date(),
        yearMonth: currentMonth,
        createdBy: OWNER_ID
      }),
      listAllocationsByTransactionId: vi
        .fn()
        .mockResolvedValue([
          { id: 'alloc-1', categoryId: EXP_CAT_ID, categoryName: 'Food', allocationKind: 'manual', amount: 500000 }
        ])
    } as unknown as TransactionsRepository;

    const budgetRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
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
      ])
    } as unknown as BudgetingRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn().mockResolvedValue([
        {
          id: WALLET_ID,
          space_id: SPACE_ID,
          name: 'Cash',
          type: 'cash',
          is_default: true,
          balance: 100000,
          status: 'active'
        }
      ])
    } as unknown as WalletsRepository;

    const service = new TransactionsService(
      txRepo,
      budgetRepo,
      walletsRepo,
      async () => createFakeDb(),
      ownerSpaceGuard
    );
    await expect(service.deleteTransaction(OWNER_SPACE, OWNER_USER, 'tx-inc-1')).rejects.toMatchObject({
      code: ErrorCodes.REVERSAL_NEGATIVE_BALANCE
    });
  });

  it('allows increasing partially spent income on the same wallet while rejecting decreases below spent balance', async () => {
    const todayWib = toWibDateString();
    const currentMonth = toWibYearMonth();
    const updatedRow = {
      id: 'tx-inc-2',
      type: 'income',
      walletId: WALLET_ID,
      categoryId: INC_CAT_ID,
      amount: 700000,
      occurredDate: todayWib,
      occurredAt: new Date(),
      yearMonth: currentMonth,
      note: 'Adjusted income',
      source: 'manual',
      ocrSubmissionKey: null,
      recurringScheduleId: null,
      createdBy: OWNER_ID,
      updatedBy: OWNER_ID,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    const txRepo = {
      findByIdInSpace: vi.fn().mockResolvedValue({
        ...updatedRow,
        amount: 500000
      }),
      listAllocationsByTransactionId: vi
        .fn()
        .mockResolvedValue([
          { id: 'alloc-1', categoryId: EXP_CAT_ID, categoryName: 'Food', allocationKind: 'manual', amount: 500000 }
        ]),
      updateTransaction: vi.fn().mockResolvedValue(updatedRow),
      deleteAllocationsByTransactionId: vi.fn().mockResolvedValue(undefined),
      insertAllocations: vi.fn().mockResolvedValue(undefined)
    } as unknown as TransactionsRepository;

    const makeBudgetRepo = () =>
      ({
        lockSpaceRow: vi.fn().mockResolvedValue(undefined),
        findCategoriesByIdsInSpace: vi.fn().mockResolvedValue([
          { id: INC_CAT_ID, name: 'Salary', type: 'income', status: 'active', isSystem: false },
          { id: EXP_CAT_ID, name: 'Food', type: 'expense', status: 'active', isSystem: false }
        ]),
        ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
          {
            id: 'b-1',
            space_id: SPACE_ID,
            category_id: EXP_CAT_ID,
            year_month: currentMonth,
            opening_balance: 0,
            allocated_amount: 500000,
            rollover_in_amount: 0,
            spent_amount: 350000,
            remaining_balance: 150000,
            warning_notified: false
          }
        ]),
        updateMonthlyBudgetRow: vi.fn().mockResolvedValue(undefined)
      }) as unknown as BudgetingRepository;

    const makeWalletsRepo = () =>
      ({
        lockWalletsInOrder: vi.fn().mockResolvedValue([
          {
            id: WALLET_ID,
            space_id: SPACE_ID,
            name: 'Cash',
            type: 'cash',
            is_default: true,
            balance: 150000,
            status: 'active'
          }
        ]),
        updateWalletBalance: vi.fn().mockResolvedValue(undefined)
      }) as unknown as WalletsRepository;

    const increaseService = new TransactionsService(
      txRepo,
      makeBudgetRepo(),
      makeWalletsRepo(),
      async () => createFakeDb(),
      ownerSpaceGuard
    );
    const increased = await increaseService.updateTransaction(OWNER_SPACE, OWNER_USER, 'tx-inc-2', {
      amount: 700000,
      allocations: [{ categoryId: EXP_CAT_ID, amount: 700000 }]
    });
    expect(increased.walletBalance).toBe(350000);

    const decreaseService = new TransactionsService(
      txRepo,
      makeBudgetRepo(),
      makeWalletsRepo(),
      async () => createFakeDb(),
      ownerSpaceGuard
    );
    await expect(
      decreaseService.updateTransaction(OWNER_SPACE, OWNER_USER, 'tx-inc-2', {
        amount: 200000,
        allocations: [{ categoryId: EXP_CAT_ID, amount: 200000 }]
      })
    ).rejects.toMatchObject({
      code: ErrorCodes.REVERSAL_NEGATIVE_BALANCE
    });
  });

  it('enforces rule_income day 1 schedule rule and retries failed rule_income logs with remainder to Dana Sisa', async () => {
    const recurringRepo = {
      lockExecutionLogByIdInSpace: vi.fn().mockResolvedValue({
        id: 'log-1',
        space_id: SPACE_ID,
        schedule_id: 'sched-1',
        scheduled_date: '2026-11-01',
        status: 'failed',
        transaction_id: null,
        failure_reason: 'wallet was blocked',
        executed_at: new Date(),
        retried_at: null,
        retried_by: null
      }),
      findScheduleByIdIncludingDeleted: vi.fn().mockResolvedValue({
        id: 'sched-1',
        spaceId: SPACE_ID,
        purpose: 'rule_income',
        type: 'income',
        frequency: 'monthly',
        walletId: WALLET_ID,
        categoryId: INC_CAT_ID,
        amount: 101,
        dayOfWeek: null,
        dayOfMonth: 1,
        monthOfYear: null,
        startDate: '2026-11-01',
        endDate: null,
        nextRunDate: '2026-12-01',
        lastRunDate: '2026-11-01',
        status: 'active',
        note: 'Monthly salary',
        createdBy: OWNER_ID,
        createdAt: new Date(),
        updatedAt: new Date()
      }),
      markLogManuallyRetried: vi.fn().mockResolvedValue({
        id: 'log-1',
        scheduleId: 'sched-1',
        scheduledDate: '2026-11-01',
        status: 'manually_retried',
        transactionId: 'tx-retry-1',
        failureReason: null,
        executedAt: new Date(),
        retriedAt: new Date(),
        retriedBy: OWNER_ID
      })
    } as unknown as RecurringRepository;

    const walletsRepo = {
      lockWalletsInOrder: vi.fn().mockResolvedValue([
        {
          id: WALLET_ID,
          space_id: SPACE_ID,
          name: 'Bank',
          type: 'bank',
          is_default: false,
          balance: 1000,
          status: 'active'
        }
      ]),
      updateWalletBalance: vi.fn().mockResolvedValue(undefined)
    } as unknown as WalletsRepository;

    const budgetingRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findCategoriesByIdsInSpace: vi.fn().mockResolvedValue([
        { id: INC_CAT_ID, name: 'Salary', type: 'income', status: 'active', isSystem: false },
        { id: EXP_CAT_ID, name: 'Needs', type: 'expense', status: 'active', isSystem: false }
      ]),
      findDanaSisaCategory: vi.fn().mockResolvedValue({
        id: DANA_SISA_ID,
        name: 'Dana Sisa',
        type: 'expense',
        status: 'active',
        isSystem: true
      }),
      findActiveRule: vi.fn().mockResolvedValue({
        id: 'rule-1',
        incomeCategoryId: INC_CAT_ID,
        status: 'active'
      }),
      listRuleLinesByRuleIds: vi.fn().mockResolvedValue([
        {
          id: 'line-1',
          ruleId: 'rule-1',
          expenseCategoryId: EXP_CAT_ID,
          percentage: 33,
          categoryName: 'Needs',
          categoryStatus: 'active'
        },
        {
          id: 'line-2',
          ruleId: 'rule-1',
          expenseCategoryId: '88888888-8888-4888-8888-888888888888',
          percentage: 67,
          categoryName: 'Wants',
          categoryStatus: 'active'
        }
      ]),
      ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
        {
          id: 'b-exp',
          space_id: SPACE_ID,
          category_id: EXP_CAT_ID,
          year_month: toWibYearMonth(),
          opening_balance: 0,
          allocated_amount: 0,
          rollover_in_amount: 0,
          spent_amount: 0,
          remaining_balance: 0,
          warning_notified: false
        },
        {
          id: 'b-dana-sisa',
          space_id: SPACE_ID,
          category_id: DANA_SISA_ID,
          year_month: toWibYearMonth(),
          opening_balance: 0,
          allocated_amount: 0,
          rollover_in_amount: 0,
          spent_amount: 0,
          remaining_balance: 0,
          warning_notified: false
        },
        {
          id: 'b-wants',
          space_id: SPACE_ID,
          category_id: '88888888-8888-4888-8888-888888888888',
          year_month: toWibYearMonth(),
          opening_balance: 0,
          allocated_amount: 0,
          rollover_in_amount: 0,
          spent_amount: 0,
          remaining_balance: 0,
          warning_notified: false
        }
      ]),
      updateMonthlyBudgetRow: vi.fn().mockResolvedValue(undefined)
    } as unknown as BudgetingRepository;

    const txRepo = {
      insertTransaction: vi.fn().mockResolvedValue({
        id: 'tx-retry-1',
        type: 'income',
        walletId: WALLET_ID,
        categoryId: INC_CAT_ID,
        amount: 101,
        occurredDate: toWibDateString(),
        occurredAt: new Date(),
        yearMonth: toWibYearMonth(),
        note: 'Monthly salary',
        source: 'recurring',
        ocrSubmissionKey: null,
        recurringScheduleId: 'sched-1',
        createdBy: OWNER_ID,
        updatedBy: null,
        createdAt: new Date(),
        updatedAt: new Date()
      }),
      insertAllocations: vi.fn().mockResolvedValue(undefined)
    } as unknown as TransactionsRepository;

    const service = new RecurringService(
      recurringRepo,
      walletsRepo,
      budgetingRepo,
      txRepo,
      async () => createFakeDb(),
      ownerSpaceGuard
    );

    await expect(
      service.createSchedule(OWNER_SPACE, OWNER_USER, {
        purpose: 'rule_income',
        frequency: 'weekly',
        walletId: WALLET_ID,
        categoryId: INC_CAT_ID,
        amount: 1000000,
        dayOfWeek: 1,
        startDate: '2026-12-01'
      })
    ).rejects.toBeInstanceOf(AppError);

    const retried = await service.retryLog(OWNER_SPACE, OWNER_USER, 'log-1');
    expect(retried.log.status).toBe('manually_retried');
    expect(retried.transaction.allocations).toEqual([
      { categoryId: EXP_CAT_ID, categoryName: 'Needs', allocationKind: 'rule', amount: 33 },
      {
        categoryId: '88888888-8888-4888-8888-888888888888',
        categoryName: 'Wants',
        allocationKind: 'rule',
        amount: 67
      },
      { categoryId: DANA_SISA_ID, categoryName: 'Dana Sisa', allocationKind: 'rounding_remainder', amount: 1 }
    ]);
  });

  it('RecurringService.updateSchedule pauses when shortened endDate leaves no future run and advances stale nextRunDate >= todayWib', async () => {
    const baseRow = {
      id: 'sched-upd-1',
      spaceId: SPACE_ID,
      purpose: 'fixed_expense',
      type: 'expense',
      frequency: 'monthly',
      walletId: WALLET_ID,
      categoryId: EXP_CAT_ID,
      amount: 50000,
      dayOfWeek: null,
      dayOfMonth: 15,
      monthOfYear: null,
      startDate: '2025-01-15',
      endDate: null,
      nextRunDate: '2025-03-15',
      lastRunDate: '2025-02-15',
      status: 'active',
      note: 'Internet',
      createdBy: OWNER_ID,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    const recurringRepo = {
      findScheduleByIdInSpace: vi.fn().mockResolvedValue(baseRow),
      updateSchedule: vi.fn(async (_tx, _spaceId, _id, patch) => ({
        ...baseRow,
        ...patch
      }))
    } as unknown as RecurringRepository;

    const walletsRepo = {
      findByIdInSpace: vi.fn().mockResolvedValue({
        id: WALLET_ID,
        name: 'Bank',
        type: 'bank',
        status: 'active',
        isDefault: false,
        balance: 500000
      })
    } as unknown as WalletsRepository;

    const budgetingRepo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findCategoriesByIdsInSpace: vi
        .fn()
        .mockResolvedValue([{ id: EXP_CAT_ID, name: 'Bills', type: 'expense', status: 'active', isSystem: false }])
    } as unknown as BudgetingRepository;

    const service = new RecurringService(
      recurringRepo,
      walletsRepo,
      budgetingRepo,
      {} as TransactionsRepository,
      async () => createFakeDb(),
      ownerSpaceGuard
    );

    const paused = await service.updateSchedule(OWNER_SPACE, OWNER_USER, 'sched-upd-1', {
      endDate: '2025-02-28'
    });
    expect(paused.status).toBe('paused');

    const todayWib = toWibDateString();
    const advanced = await service.updateSchedule(OWNER_SPACE, OWNER_USER, 'sched-upd-1', {
      endDate: '2099-12-31',
      status: 'active'
    });
    expect(advanced.status).toBe('active');
    expect(advanced.nextRunDate >= todayWib).toBe(true);
  });
});
