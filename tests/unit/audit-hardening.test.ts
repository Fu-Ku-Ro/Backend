import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppDb } from '../../src/db';
import { AiIntakeRepository } from '../../src/modules/ai-intake/repository';
import { AiIntakeService } from '../../src/modules/ai-intake/service';
import { updateMeBodySchema } from '../../src/modules/auth/schema';
import { BudgetingRepository } from '../../src/modules/budgeting/repository';
import { BudgetingService } from '../../src/modules/budgeting/service';
import { DebtsService } from '../../src/modules/debts/service';
import { InternalJobsRepository } from '../../src/modules/internal-jobs/repository';
import { InternalJobsService } from '../../src/modules/internal-jobs/service';
import { SpacesRepository } from '../../src/modules/spaces/repository';
import { SpacesService } from '../../src/modules/spaces/service';
import { SummariesRepository } from '../../src/modules/summaries/repository';
import { SummariesService } from '../../src/modules/summaries/service';
import { TransactionsRepository } from '../../src/modules/transactions/repository';
import { TransactionsService } from '../../src/modules/transactions/service';
import { WalletsRepository } from '../../src/modules/wallets/repository';
import { WalletsService } from '../../src/modules/wallets/service';
import { executeRecurringScheduleInTx } from '../../src/shared/domain/recurringExecutor';
import { SpaceGuardExecutor } from '../../src/shared/domain/spaceGuards';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { httpUrlSchema, safePageSchema, uuidSchema } from '../../src/shared/http/validation';
import { logger } from '../../src/shared/logging/logger';
import { createErrorMiddleware } from '../../src/shared/middlewares/errorMiddleware';
import { addDecimal8, parseDecimal8 } from '../../src/shared/money/decimal';
import { assertSafeIdrSum } from '../../src/shared/money/idr';
import { advanceRunDateToAtLeastWib } from '../../src/shared/time/recurring';
import { toWibDateString, toWibYearMonth } from '../../src/shared/time/wib';
import { createGeminiParserProvider } from '../../src/config/gemini';
import * as envModule from '../../src/config/env';
import * as firebaseModule from '../../src/config/firebase';
import { dispatchFcmBestEffort } from '../../src/shared/notifications/dispatcher';

const SPACE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_MEM_ID = '44444444-4444-4444-8444-444444444444';
const MEMBER_MEM_ID = '55555555-5555-4555-8555-555555555555';
const WALLET_ID = '66666666-6666-4666-8666-666666666666';
const RDN_WALLET_ID = '77777777-7777-4777-8777-777777777777';
const BLOCKED_WALLET_ID = '88888888-8888-4888-8888-888888888888';
const INC_CAT_ID = '99999999-9999-4999-8999-999999999999';
const EXP_CAT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DANA_SISA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PARTY_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const OWNER_SPACE = { spaceId: SPACE_ID, role: 'owner' as const, status: 'active' as const, ownerTier: 'pro' as const };
const MEMBER_SPACE = {
  spaceId: SPACE_ID,
  role: 'member' as const,
  status: 'active' as const,
  ownerTier: 'pro' as const
};
const OWNER_USER = { id: OWNER_ID, email: 'owner@example.com' };
const MEMBER_USER = { id: MEMBER_ID, email: 'member@example.com' };

function makeGuard(overrides?: Partial<SpaceGuardExecutor>): SpaceGuardExecutor {
  return {
    verifyLiveSpaceAccess: vi.fn(async (_tx, spaceId) => ({
      spaceId,
      role: 'owner' as const,
      status: 'active' as const,
      ownerTier: 'pro' as const
    })),
    isMonthSealed: vi.fn().mockResolvedValue(false),
    assertMonthNotSealed: vi.fn().mockResolvedValue(undefined),
    ...overrides
  };
}

function makeFakeDb() {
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
        returning: vi.fn().mockResolvedValue([{ id: 'notif-1' }])
      }))
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn().mockResolvedValue(undefined)
      }))
    })),
    delete: vi.fn(() => ({
      where: vi.fn().mockResolvedValue(undefined)
    }))
  };
  tx.transaction = vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx));

  const db = {
    transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx)),
    select: tx.select,
    insert: tx.insert,
    update: tx.update,
    delete: tx.delete
  };
  return { db: db as unknown as AppDb, tx };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Audit hardening regressions', () => {
  describe('live in-tx space guards & ownership invariants', () => {
    it('rejects stale spaceContext inside tx on transferOwnership, createWallet, and createTransaction', async () => {
      const revokedGuard = makeGuard({
        verifyLiveSpaceAccess: vi
          .fn()
          .mockRejectedValue(new AppError(ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, 403, 'Revoked'))
      });
      const { db } = makeFakeDb();

      const spacesRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue({ id: SPACE_ID })
      } as unknown as SpacesRepository;
      const spacesService = new SpacesService(spacesRepo, async () => db, revokedGuard);
      await expect(
        spacesService.transferOwnership(OWNER_SPACE, OWNER_USER, {
          targetMembershipId: MEMBER_MEM_ID,
          confirmDowngrade: false
        })
      ).rejects.toMatchObject({ code: ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, statusCode: 403 });

      const walletsRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue({ id: SPACE_ID })
      } as unknown as WalletsRepository;
      const walletsService = new WalletsService(walletsRepo, async () => db, revokedGuard);
      await expect(
        walletsService.createWallet(OWNER_SPACE, OWNER_USER, { name: 'BCA', type: 'bank' })
      ).rejects.toMatchObject({ code: ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, statusCode: 403 });

      const budgetingRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue(undefined)
      } as unknown as BudgetingRepository;
      const txService = new TransactionsService(
        {} as TransactionsRepository,
        budgetingRepo,
        {} as WalletsRepository,
        async () => db,
        revokedGuard
      );
      await expect(
        txService.createTransaction(OWNER_SPACE, OWNER_USER, {
          type: 'expense',
          walletId: WALLET_ID,
          categoryId: EXP_CAT_ID,
          amount: 10000,
          occurredDate: toWibDateString()
        })
      ).rejects.toMatchObject({ code: ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, statusCode: 403 });
    });

    it('returns 422 OWNER_LEAVE_REQUIRES_TRANSFER (not 500) when caller became Owner concurrently', async () => {
      const guard = makeGuard({
        verifyLiveSpaceAccess: vi.fn().mockResolvedValue({
          spaceId: SPACE_ID,
          role: 'owner',
          status: 'active',
          ownerTier: 'pro'
        })
      });
      const spacesRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue({ id: SPACE_ID })
      } as unknown as SpacesRepository;
      const { db } = makeFakeDb();
      const service = new SpacesService(spacesRepo, async () => db, guard);

      await expect(service.leaveSpace(MEMBER_SPACE, MEMBER_USER)).rejects.toMatchObject({
        code: ErrorCodes.OWNER_LEAVE_REQUIRES_TRANSFER,
        statusCode: 422
      });
    });

    it('allows transferOwnership tier upgrade without confirmDowngrade', async () => {
      const guard = makeGuard({
        verifyLiveSpaceAccess: vi.fn().mockResolvedValue({
          spaceId: SPACE_ID,
          role: 'owner',
          status: 'active',
          ownerTier: 'free'
        })
      });
      const spacesRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue({ id: SPACE_ID }),
        listSpaceMembershipsCore: vi.fn().mockResolvedValue([
          {
            membershipId: OWNER_MEM_ID,
            userId: OWNER_ID,
            email: 'owner@example.com',
            displayName: 'Owner',
            role: 'owner',
            status: 'active',
            joinedAt: new Date('2026-01-01T00:00:00Z'),
            planTier: 'free'
          },
          {
            membershipId: MEMBER_MEM_ID,
            userId: MEMBER_ID,
            email: 'member@example.com',
            displayName: 'Pro Member',
            role: 'member',
            status: 'active',
            joinedAt: new Date('2026-01-02T00:00:00Z'),
            planTier: 'pro'
          }
        ]),
        findTierConfig: vi.fn().mockResolvedValue({ additionalWalletLimit: null, maxMembers: 10 }),
        listSpaceWalletsForTier: vi.fn().mockResolvedValue([
          { id: WALLET_ID, isDefault: true, status: 'active', createdAt: new Date('2026-01-01T00:00:00Z') },
          { id: BLOCKED_WALLET_ID, isDefault: false, status: 'blocked', createdAt: new Date('2026-01-02T00:00:00Z') }
        ]),
        updateSpaceOwner: vi.fn().mockResolvedValue(undefined),
        applyMembershipTierUpdate: vi.fn().mockResolvedValue(undefined),
        deleteMemberPermissions: vi.fn().mockResolvedValue(undefined),
        updateWalletStatus: vi.fn().mockResolvedValue(undefined)
      } as unknown as SpacesRepository;
      const { db } = makeFakeDb();
      const service = new SpacesService(spacesRepo, async () => db, guard);

      const res = await service.transferOwnership({ ...OWNER_SPACE, ownerTier: 'free' }, OWNER_USER, {
        targetMembershipId: MEMBER_MEM_ID,
        confirmDowngrade: false
      });
      expect(res.newOwnerMembershipId).toBe(MEMBER_MEM_ID);
      expect(res.walletsBlocked).toBe(0);
      expect(res.membersSuspended).toBe(0);
      expect(spacesRepo.updateWalletStatus).toHaveBeenCalledWith(expect.anything(), BLOCKED_WALLET_ID, 'active');
    });
  });

  describe('timeouts, FCM chunking, and deliveredUserIds', () => {
    it('chunks FCM multicast > 500 tokens and marks fcmDispatchedAt only for delivered users', async () => {
      const sendEachForMulticast = vi.fn().mockImplementation(async ({ tokens }: { tokens: string[] }) => ({
        responses: tokens.map((_t, idx) =>
          idx === 0 && tokens.length === 500
            ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
            : { success: true }
        )
      }));
      vi.spyOn(firebaseModule, 'getFirebaseMessaging').mockReturnValue({ sendEachForMulticast } as never);

      const rows = Array.from({ length: 501 }, (_, i) => ({
        userId: `user-${i}`,
        token: `tok-${i}`,
        notificationPreferences: { push: true }
      }));

      const deletedWhere = vi.fn().mockResolvedValue(undefined);
      let updatedSetPayload: unknown = null;
      const updatedWhere = vi.fn().mockResolvedValue(undefined);

      const fakeDb = {
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            innerJoin: vi.fn(() => ({
              where: vi.fn().mockResolvedValue(rows)
            }))
          }))
        })),
        delete: vi.fn(() => ({ where: deletedWhere })),
        update: vi.fn(() => ({
          set: vi.fn((payload) => {
            updatedSetPayload = payload;
            return { where: updatedWhere };
          })
        }))
      } as unknown as AppDb;

      await dispatchFcmBestEffort(fakeDb, {
        notificationId: 'notif-1',
        recipientUserIds: rows.map((r) => r.userId),
        title: 'Alert',
        message: 'Test',
        eventType: 'BUDGET_WARNING_80'
      });

      expect(sendEachForMulticast).toHaveBeenCalledTimes(2);
      expect(sendEachForMulticast.mock.calls[0][0].tokens).toHaveLength(500);
      expect(sendEachForMulticast.mock.calls[1][0].tokens).toHaveLength(1);
      expect(deletedWhere).toHaveBeenCalledTimes(1);
      expect(updatedSetPayload).toMatchObject({ fcmDispatchedAt: expect.any(Date) });
      expect(updatedWhere).toHaveBeenCalledTimes(1);
    });

    it('handles FCM timeout and Gemini timeout without unhandled rejections', async () => {
      vi.useFakeTimers();
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      try {
        // 1. FCM rejects after timeout
        vi.spyOn(firebaseModule, 'getFirebaseMessaging').mockReturnValue({
          sendEachForMulticast: vi.fn(
            () =>
              new Promise((_resolve, reject) => {
                setTimeout(() => reject(new Error('LATE_FCM_REJECTION')), 5000);
              })
          )
        } as never);

        const fcmDb = {
          select: vi.fn(() => ({
            from: vi.fn(() => ({
              innerJoin: vi.fn(() => ({
                where: vi
                  .fn()
                  .mockResolvedValue([{ userId: OWNER_ID, token: 'tok-1', notificationPreferences: { push: true } }])
              }))
            }))
          }))
        } as unknown as AppDb;

        const fcmPromise = dispatchFcmBestEffort(fcmDb, {
          notificationId: 'notif-timeout',
          recipientUserIds: [OWNER_ID],
          title: 'Test',
          message: 'Timeout',
          eventType: 'TEST'
        });
        await vi.advanceTimersByTimeAsync(2600);
        await fcmPromise;
        await vi.advanceTimersByTimeAsync(3000);

        // 2. Gemini rejects after 5s timeout
        vi.spyOn(envModule, 'getEnv').mockReturnValue({
          GEMINI_API_KEY: 'fake-key-for-timeout-test',
          GEMINI_MODEL: 'gemini-2.5-flash'
        } as ReturnType<typeof envModule.getEnv>);
        vi.doMock('@google/genai', () => ({
          GoogleGenAI: class {
            models = {
              generateContent: () =>
                new Promise((_resolve, reject) => {
                  setTimeout(() => reject(new Error('LATE_GEMINI_REJECTION')), 8000);
                })
            };
          }
        }));

        const provider = createGeminiParserProvider();
        const geminiPromise = provider('beli kopi 20rb', {
          todayWib: '2026-12-25',
          userRole: 'owner',
          wallets: [],
          expenseCategories: [],
          debtParties: []
        });
        const caught = geminiPromise.catch((err) => err);
        await vi.advanceTimersByTimeAsync(5100);
        const geminiErr = await caught;
        await vi.advanceTimersByTimeAsync(4000);

        expect(geminiErr).toMatchObject({ code: ErrorCodes.AI_PROVIDER_UNAVAILABLE, statusCode: 503 });
        expect(unhandled).toHaveLength(0);
      } finally {
        process.off('unhandledRejection', onUnhandled);
        vi.doUnmock('@google/genai');
      }
    });
  });

  describe('sealed month period locks', () => {
    it('rejects writes with 422 PERIOD_LOCKED, marks getBudgets isClosedMonth=true, and serves summary snapshot', async () => {
      const currentMonth = toWibYearMonth();
      const sealedGuard = makeGuard({
        isMonthSealed: vi.fn().mockResolvedValue(true),
        assertMonthNotSealed: vi.fn().mockRejectedValue(new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Month is closed'))
      });
      const { db } = makeFakeDb();

      const txService = new TransactionsService(
        {} as TransactionsRepository,
        { lockSpaceRow: vi.fn().mockResolvedValue(undefined) } as unknown as BudgetingRepository,
        {} as WalletsRepository,
        async () => db,
        sealedGuard
      );
      await expect(
        txService.createTransaction(OWNER_SPACE, OWNER_USER, {
          type: 'expense',
          walletId: WALLET_ID,
          categoryId: EXP_CAT_ID,
          amount: 10000,
          occurredDate: toWibDateString()
        })
      ).rejects.toMatchObject({ code: ErrorCodes.PERIOD_LOCKED, statusCode: 422 });

      const budgetRepo = {
        listSpaceCategories: vi
          .fn()
          .mockResolvedValue([
            { id: DANA_SISA_ID, name: 'Dana Sisa', type: 'expense', status: 'active', isSystem: true }
          ]),
        listMonthlyBudgets: vi.fn().mockResolvedValue([]),
        findLatestPriorDanaSisaClosingBalance: vi.fn().mockResolvedValue(0)
      } as unknown as BudgetingRepository;
      const budgetingService = new BudgetingService(budgetRepo, async () => db, sealedGuard);
      const budgetView = await budgetingService.getBudgets(OWNER_SPACE, { yearMonth: currentMonth });
      expect(budgetView.isClosedMonth).toBe(true);

      const summariesRepo = {
        findSnapshotByMonth: vi.fn().mockResolvedValue({
          yearMonth: currentMonth,
          totalRegularIncome: 100000,
          totalRegularExpense: 40000,
          totalAssetPurchases: 0,
          totalAssetSales: 0,
          totalBorrowed: 0,
          totalDebtRepaid: 0,
          totalLent: 0,
          totalLoanCollected: 0,
          danaSisaOpening: 0,
          danaSisaInflows: 0,
          danaSisaSpent: 0,
          danaSisaRolloverIn: 0,
          danaSisaClosing: 0,
          danaSisaUsagePct: '0.00',
          categoryBreakdown: []
        }),
        computeMonthlySummaryLive: vi.fn()
      } as unknown as SummariesRepository;
      const summariesService = new SummariesService(summariesRepo, async () => db);
      const summary = await summariesService.getMonthlySummary(OWNER_SPACE, currentMonth);
      expect(summary.source).toBe('snapshot');
      expect(summariesRepo.computeMonthlySummaryLive).not.toHaveBeenCalled();
    });
  });

  describe('transaction reversals, edits, and budget rules', () => {
    it('aggregates duplicate categoryId allocations when deleting income and emits 80% warning when shrunk', async () => {
      const currentMonth = toWibYearMonth();
      const txRepo = {
        findByIdInSpace: vi.fn().mockResolvedValue({
          id: 'tx-dup',
          type: 'income',
          walletId: WALLET_ID,
          categoryId: INC_CAT_ID,
          amount: 200000,
          occurredDate: toWibDateString(),
          yearMonth: currentMonth
        }),
        listAllocationsByTransactionId: vi.fn().mockResolvedValue([
          { id: 'a1', categoryId: EXP_CAT_ID, allocationKind: 'manual', amount: 120000 },
          { id: 'a2', categoryId: EXP_CAT_ID, allocationKind: 'manual', amount: 80000 }
        ]),
        deleteAllocationsByTransactionId: vi.fn().mockResolvedValue(undefined),
        softDeleteTransaction: vi.fn().mockResolvedValue(undefined)
      } as unknown as TransactionsRepository;

      const budgetingRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue(undefined),
        findCategoriesByIdsInSpace: vi
          .fn()
          .mockResolvedValue([{ id: EXP_CAT_ID, name: 'Food', type: 'expense', status: 'active', isSystem: false }]),
        ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
          {
            id: 'b-food',
            space_id: SPACE_ID,
            category_id: EXP_CAT_ID,
            year_month: currentMonth,
            opening_balance: 0,
            allocated_amount: 1000000,
            rollover_in_amount: 0,
            spent_amount: 680000,
            remaining_balance: 320000,
            warning_notified: false
          }
        ]),
        updateMonthlyBudgetRow: vi.fn().mockResolvedValue(undefined)
      } as unknown as BudgetingRepository;

      const walletsRepo = {
        lockWalletsInOrder: vi
          .fn()
          .mockResolvedValue([{ id: WALLET_ID, space_id: SPACE_ID, type: 'bank', status: 'active', balance: 500000 }]),
        updateWalletBalance: vi.fn().mockResolvedValue(undefined)
      } as unknown as WalletsRepository;

      const { db, tx } = makeFakeDb();
      (tx.select as ReturnType<typeof vi.fn>).mockReturnValueOnce({
        from: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            where: vi.fn().mockResolvedValue([{ userId: OWNER_ID, notificationPreferences: {} }])
          }))
        }))
      });
      const service = new TransactionsService(txRepo, budgetingRepo, walletsRepo, async () => db, makeGuard());
      await service.deleteTransaction(OWNER_SPACE, OWNER_USER, 'tx-dup');

      // 1,000,000 - (120,000 + 80,000) = 800,000 allocated; 680,000 / 800,000 = 85% >= 80%
      expect(budgetingRepo.updateMonthlyBudgetRow).toHaveBeenCalledWith(
        expect.anything(),
        SPACE_ID,
        'b-food',
        {
          allocatedAmount: 800000,
          spentAmount: 680000,
          remainingBalance: 120000,
          warningNotified: true
        },
        expect.any(Date)
      );
      expect(tx.insert).toHaveBeenCalled();
    });

    it('rejects archived/blocked old wallet on update/delete and skips warning spam on note-only expense edit', async () => {
      const currentMonth = toWibYearMonth();
      const existingExpense = {
        id: 'tx-exp',
        type: 'expense',
        walletId: WALLET_ID,
        categoryId: EXP_CAT_ID,
        amount: 90000,
        occurredDate: toWibDateString(),
        occurredAt: new Date(),
        yearMonth: currentMonth,
        note: 'Old note',
        source: 'manual',
        ocrSubmissionKey: null,
        recurringScheduleId: null,
        createdBy: OWNER_ID,
        updatedBy: null,
        createdAt: new Date(),
        updatedAt: new Date()
      };

      // 1. Blocked old wallet rejected on update & delete
      const blockedWalletsRepo = {
        lockWalletsInOrder: vi
          .fn()
          .mockResolvedValue([{ id: WALLET_ID, space_id: SPACE_ID, type: 'bank', status: 'blocked', balance: 500000 }])
      } as unknown as WalletsRepository;
      const baseTxRepo = {
        findByIdInSpace: vi.fn().mockResolvedValue(existingExpense),
        listAllocationsByTransactionId: vi.fn().mockResolvedValue([]),
        updateTransaction: vi.fn().mockResolvedValue({ ...existingExpense, note: 'New note' })
      } as unknown as TransactionsRepository;
      const baseBudgetRepo = {
        lockSpaceRow: vi.fn().mockResolvedValue(undefined),
        findCategoriesByIdsInSpace: vi
          .fn()
          .mockResolvedValue([{ id: EXP_CAT_ID, name: 'Food', type: 'expense', status: 'active', isSystem: false }]),
        ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
          {
            id: 'b-food',
            space_id: SPACE_ID,
            category_id: EXP_CAT_ID,
            year_month: currentMonth,
            opening_balance: 0,
            allocated_amount: 100000,
            rollover_in_amount: 0,
            spent_amount: 90000,
            remaining_balance: 10000,
            warning_notified: false
          }
        ])
      } as unknown as BudgetingRepository;

      const { db: dbBlocked } = makeFakeDb();
      const blockedService = new TransactionsService(
        baseTxRepo,
        baseBudgetRepo,
        blockedWalletsRepo,
        async () => dbBlocked,
        makeGuard()
      );
      await expect(
        blockedService.updateTransaction(OWNER_SPACE, OWNER_USER, 'tx-exp', { note: 'Edit' })
      ).rejects.toMatchObject({ code: ErrorCodes.WALLET_BLOCKED, statusCode: 422 });
      await expect(blockedService.deleteTransaction(OWNER_SPACE, OWNER_USER, 'tx-exp')).rejects.toMatchObject({
        code: ErrorCodes.WALLET_BLOCKED,
        statusCode: 422
      });

      // 2. Note-only edit on active wallet skips ledger mutation & warning notification
      const activeWalletsRepo = {
        lockWalletsInOrder: vi
          .fn()
          .mockResolvedValue([{ id: WALLET_ID, space_id: SPACE_ID, type: 'bank', status: 'active', balance: 500000 }]),
        updateWalletBalance: vi.fn()
      } as unknown as WalletsRepository;
      const { db, tx } = makeFakeDb();
      const noteOnlyService = new TransactionsService(
        baseTxRepo,
        baseBudgetRepo,
        activeWalletsRepo,
        async () => db,
        makeGuard()
      );
      const updated = await noteOnlyService.updateTransaction(OWNER_SPACE, OWNER_USER, 'tx-exp', {
        note: 'Updated note only'
      });
      expect(updated.note).toBe('New note');
      expect(activeWalletsRepo.updateWalletBalance).not.toHaveBeenCalled();
      expect(tx.insert).not.toHaveBeenCalled();
    });

    it('allows Dana Sisa inside BudgetingRule and returns HTTP 400 for CATEGORY_TYPE_MISMATCH', async () => {
      const repo = {
        lockSpaceRow: vi.fn().mockResolvedValue(undefined),
        findCategoriesByIdsInSpace: vi.fn().mockResolvedValue([
          { id: INC_CAT_ID, name: 'Salary', type: 'income', status: 'active', isSystem: false },
          { id: DANA_SISA_ID, name: 'Dana Sisa', type: 'expense', status: 'active', isSystem: true }
        ]),
        findActiveRule: vi.fn().mockResolvedValue(null),
        createRuleWithLines: vi.fn().mockResolvedValue({
          id: 'rule-ds',
          incomeCategoryId: INC_CAT_ID,
          status: 'active',
          effectiveMonth: toWibYearMonth(),
          activatedAt: new Date(),
          retiredAt: null,
          createdAt: new Date()
        })
      } as unknown as BudgetingRepository;
      const { db } = makeFakeDb();
      const service = new BudgetingService(repo, async () => db, makeGuard());

      const rule = await service.createOrScheduleRule(OWNER_SPACE, OWNER_USER, {
        incomeCategoryId: INC_CAT_ID,
        lines: [{ expenseCategoryId: DANA_SISA_ID, percentage: 100 }]
      });
      expect(rule.status).toBe('active');

      // Wrong type (income category as allocation line) -> HTTP 400
      await expect(
        service.createOrScheduleRule(OWNER_SPACE, OWNER_USER, {
          incomeCategoryId: INC_CAT_ID,
          lines: [{ expenseCategoryId: INC_CAT_ID, percentage: 100 }]
        })
      ).rejects.toMatchObject({ code: ErrorCodes.CATEGORY_TYPE_MISMATCH, statusCode: 400 });
    });
  });

  describe('validation bounds, error middleware, and recurring O(1) math', () => {
    it('normalizes uppercase UUIDs, blocks javascript: URLs, and caps safePageSchema', () => {
      expect(uuidSchema.parse('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');

      expect(httpUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
      expect(httpUrlSchema.safeParse('https://example.com/avatar.png').success).toBe(true);
      expect(updateMeBodySchema.safeParse({ photoUrl: 'javascript:alert(1)' }).success).toBe(false);
      expect(updateMeBodySchema.safeParse({ photoUrl: 'https://example.com/a.jpg' }).success).toBe(true);

      expect(safePageSchema.safeParse('999999999999999').success).toBe(false);
      expect(safePageSchema.parse('42')).toBe(42);
    });

    it('rejects NUMERIC(24,8) decimal overflow, IDR sum overflow, and pre-2020 recurring dates; jumps O(1)', () => {
      expect(() => parseDecimal8('10000000000000000')).toThrow();
      expect(() => addDecimal8('9999999999999999.99999999', '0.00000001')).toThrow();
      expect(() => assertSafeIdrSum(Number.MAX_SAFE_INTEGER, 1, 'walletBalance')).toThrow(
        expect.objectContaining({ statusCode: 422 })
      );

      expect(() =>
        advanceRunDateToAtLeastWib({
          frequency: 'daily',
          currentRunDate: '2019-12-31',
          minDate: '2026-12-25',
          inclusive: false
        })
      ).toThrow();

      expect(
        advanceRunDateToAtLeastWib({
          frequency: 'daily',
          currentRunDate: '2020-01-01',
          minDate: '2026-12-25',
          inclusive: false
        })
      ).toBe('2026-12-26');
    });

    it('sets Retry-After header on 429 and sanitizes PostgreSQL errors in logs', () => {
      const loggerSpy = vi.spyOn(logger, 'error').mockImplementation(() => undefined as never);
      const middleware = createErrorMiddleware(true);

      const headers = new Map<string, string>();
      const makeRes = () => {
        const res = {
          locals: {} as Record<string, unknown>,
          statusCode: 200,
          body: null as unknown,
          setHeader: vi.fn((k: string, v: string) => headers.set(k, v)),
          status: vi.fn(function (this: typeof res, code: number) {
            this.statusCode = code;
            return this;
          }),
          json: vi.fn(function (this: typeof res, payload: unknown) {
            this.body = payload;
            return this;
          })
        };
        return res;
      };

      const res429 = makeRes();
      middleware(
        new AppError(ErrorCodes.RATE_LIMIT_EXCEEDED, 429, 'Slow down', { retryAfterSeconds: 12 }),
        { requestId: 'req-1', method: 'POST', originalUrl: '/api/v1/space/invites' } as express.Request,
        res429 as unknown as express.Response,
        vi.fn()
      );
      expect(headers.get('Retry-After')).toBe('12');
      expect(res429.statusCode).toBe(429);

      const pgErr = Object.assign(new Error('SECRET_DB_DETAIL_LEAK'), {
        code: '23505',
        constraint: 'uq_test'
      });
      const res500 = makeRes();
      middleware(
        pgErr,
        { requestId: 'req-2', method: 'POST', originalUrl: '/api/v1/test' } as express.Request,
        res500 as unknown as express.Response,
        vi.fn()
      );
      expect(res500.statusCode).toBe(500);
      const loggedJson = JSON.stringify(loggerSpy.mock.calls[0]);
      expect(loggedJson).toContain('23505');
      expect(loggedJson).not.toContain('SECRET_DB_DETAIL_LEAK');
    });
  });

  describe('InternalJobsService & recurringExecutor', () => {
    it('records status=failed on listSpacesBatch fatal error and skips phantom prevMonth reset for new spaces', async () => {
      const jobsRepoFatal = {
        insertJobRunLog: vi.fn().mockResolvedValue(99),
        listSpacesBatch: vi.fn().mockRejectedValue(new Error('DB down')),
        finishJobRunLog: vi.fn().mockResolvedValue(undefined)
      } as unknown as InternalJobsRepository;
      const { db } = makeFakeDb();
      const fatalService = new InternalJobsService(
        jobsRepoFatal,
        {} as BudgetingRepository,
        {} as WalletsRepository,
        {} as TransactionsRepository,
        {} as SummariesRepository,
        async () => db,
        () => new Date('2026-12-25T00:05:00+07:00')
      );
      await expect(fatalService.runDailyWib({ batchSize: 10 })).rejects.toThrow('DB down');
      expect(jobsRepoFatal.finishJobRunLog).toHaveBeenCalledWith(
        expect.anything(),
        99,
        expect.objectContaining({ status: 'failed' })
      );

      // Brand-new space created in 2026-12 skips prevMonth (2026-11) reset
      const jobsRepoNew = {
        insertJobRunLog: vi.fn().mockResolvedValue(100),
        listSpacesBatch: vi.fn().mockResolvedValue({
          spaces: [{ id: SPACE_ID, createdAt: new Date('2026-12-10T03:00:00Z') }],
          hasMore: false
        }),
        hasCompletedSpaceJob: vi.fn().mockResolvedValue(true),
        promoteScheduledRuleForSpace: vi.fn().mockResolvedValue(undefined),
        listDueRecurringSchedules: vi.fn().mockResolvedValue([]),
        finishJobRunLog: vi.fn().mockResolvedValue(undefined)
      } as unknown as InternalJobsRepository;
      const budgetingRepo = { lockSpaceRow: vi.fn().mockResolvedValue(undefined) } as unknown as BudgetingRepository;
      const newSpaceService = new InternalJobsService(
        jobsRepoNew,
        budgetingRepo,
        {} as WalletsRepository,
        {} as TransactionsRepository,
        {} as SummariesRepository,
        async () => db,
        () => new Date('2026-12-25T00:05:00+07:00')
      );
      await newSpaceService.runDailyWib({ batchSize: 10 });
      expect(jobsRepoNew.hasCompletedSpaceJob).not.toHaveBeenCalledWith(
        expect.anything(),
        SPACE_ID,
        'month_end_reset',
        '2026-11'
      );
    });

    it('fails rule_income without matching active rule (422 RECURRING_INVALID_SCHEDULE) and emits success notification on fixed_expense', async () => {
      const { tx } = makeFakeDb();
      const baseWalletsRepo = {
        lockWalletsInOrder: vi
          .fn()
          .mockResolvedValue([{ id: WALLET_ID, space_id: SPACE_ID, type: 'bank', status: 'active', balance: 500000 }]),
        updateWalletBalance: vi.fn().mockResolvedValue(undefined)
      } as unknown as WalletsRepository;
      const noRuleBudgetRepo = {
        findCategoriesByIdsInSpace: vi
          .fn()
          .mockResolvedValue([{ id: INC_CAT_ID, name: 'Salary', type: 'income', status: 'active', isSystem: false }]),
        findDanaSisaCategory: vi.fn().mockResolvedValue({ id: DANA_SISA_ID, name: 'Dana Sisa' }),
        findActiveRule: vi.fn().mockResolvedValue(null)
      } as unknown as BudgetingRepository;

      await expect(
        executeRecurringScheduleInTx(tx as never, {
          schedule: {
            id: 'sched-inc',
            spaceId: SPACE_ID,
            purpose: 'rule_income',
            walletId: WALLET_ID,
            categoryId: INC_CAT_ID,
            amount: 100000,
            note: 'Salary',
            createdBy: OWNER_ID
          } as never,
          occurredDate: '2026-12-25',
          actorUserId: OWNER_ID,
          now: new Date(),
          walletsRepo: baseWalletsRepo,
          budgetingRepo: noRuleBudgetRepo,
          txRepo: {} as TransactionsRepository
        })
      ).rejects.toMatchObject({ code: ErrorCodes.RECURRING_INVALID_SCHEDULE, statusCode: 422 });

      // fixed_expense emits RECURRING_EXECUTION_SUCCEEDED
      const expBudgetRepo = {
        findCategoriesByIdsInSpace: vi
          .fn()
          .mockResolvedValue([
            { id: EXP_CAT_ID, name: 'Internet', type: 'expense', status: 'active', isSystem: false }
          ]),
        ensureAndLockMonthlyBudgets: vi.fn().mockResolvedValue([
          {
            id: 'b-net',
            space_id: SPACE_ID,
            category_id: EXP_CAT_ID,
            year_month: '2026-12',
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
      const expTxRepo = {
        insertTransaction: vi.fn().mockResolvedValue({
          id: 'tx-rec',
          type: 'expense',
          walletId: WALLET_ID,
          categoryId: EXP_CAT_ID,
          amount: 100000,
          occurredDate: '2026-12-25',
          occurredAt: new Date(),
          yearMonth: '2026-12',
          note: 'WiFi',
          source: 'recurring',
          ocrSubmissionKey: null,
          recurringScheduleId: 'sched-exp',
          createdBy: OWNER_ID,
          updatedBy: null,
          createdAt: new Date(),
          updatedAt: new Date()
        })
      } as unknown as TransactionsRepository;

      // Provide one active member so insertSpaceNotificationInTx creates a persisted notification
      (tx.select as ReturnType<typeof vi.fn>).mockReturnValueOnce({
        from: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            where: vi.fn().mockResolvedValue([{ userId: OWNER_ID, notificationPreferences: {} }])
          }))
        }))
      });

      const res = await executeRecurringScheduleInTx(tx as never, {
        schedule: {
          id: 'sched-exp',
          spaceId: SPACE_ID,
          purpose: 'fixed_expense',
          walletId: WALLET_ID,
          categoryId: EXP_CAT_ID,
          amount: 100000,
          note: 'WiFi',
          createdBy: OWNER_ID
        } as never,
        occurredDate: '2026-12-25',
        actorUserId: OWNER_ID,
        now: new Date(),
        walletsRepo: baseWalletsRepo,
        budgetingRepo: expBudgetRepo,
        txRepo: expTxRepo
      });
      expect(res.notifications.some((n) => n.eventType === 'RECURRING_EXECUTION_SUCCEEDED')).toBe(true);
    });
  });

  describe('AiIntakeService hardening', () => {
    it('rejects future occurredDate before reserving rate-limit slot or calling Gemini', async () => {
      const aiRepo = {
        reserveIngestionSlot: vi.fn(),
        finalizeIngestionLog: vi.fn(),
        loadSpaceContextCatalog: vi.fn()
      } as unknown as AiIntakeRepository;
      const aiParser = vi.fn();
      const { db } = makeFakeDb();
      const service = new AiIntakeService(
        aiRepo,
        {} as TransactionsService,
        {} as DebtsService,
        aiParser,
        async () => db
      );

      await expect(
        service.ingest(OWNER_SPACE, OWNER_USER, {
          text: 'beli kopi 20rb',
          mode: 'preview',
          sourceChannel: 'web',
          occurredDate: '2099-01-01'
        })
      ).rejects.toMatchObject({ code: ErrorCodes.FUTURE_DATE_NOT_ALLOWED, statusCode: 422 });
      expect(aiRepo.reserveIngestionSlot).not.toHaveBeenCalled();
      expect(aiParser).not.toHaveBeenCalled();
    });

    it('allows borrow inflow into Dana Sisa without 3-char note and rejects rdn/blocked wallets with 422', async () => {
      const aiRepo = {
        reserveIngestionSlot: vi.fn().mockResolvedValue('log-1'),
        finalizeIngestionLog: vi.fn().mockResolvedValue(undefined),
        loadSpaceContextCatalog: vi.fn().mockResolvedValue({
          wallets: [
            { id: WALLET_ID, name: 'BCA', type: 'bank', status: 'active', isDefault: true },
            { id: RDN_WALLET_ID, name: 'RDN', type: 'rdn', status: 'active', isDefault: false },
            { id: BLOCKED_WALLET_ID, name: 'Old', type: 'bank', status: 'blocked', isDefault: false }
          ],
          expenseCategories: [{ id: DANA_SISA_ID, name: 'Dana Sisa', isSystem: true, permitted: true }],
          debtParties: [{ id: PARTY_ID, name: 'Budi' }]
        })
      } as unknown as AiIntakeRepository;
      const { db } = makeFakeDb();

      // 1. borrow inflow to Dana Sisa with null note -> allowed in preview
      const borrowService = new AiIntakeService(
        aiRepo,
        {} as TransactionsService,
        {} as DebtsService,
        vi.fn().mockResolvedValue({
          status: 'supported',
          operation: 'borrow',
          amount: 100000,
          walletId: WALLET_ID,
          categoryId: DANA_SISA_ID,
          partyId: PARTY_ID,
          occurredDate: null,
          dueDate: null,
          note: null
        }),
        async () => db
      );
      const borrowRes = await borrowService.ingest(OWNER_SPACE, OWNER_USER, {
        text: 'pinjam budi 100rb',
        mode: 'preview',
        sourceChannel: 'web'
      });
      expect(borrowRes.statusCode).toBe(200);

      // 2. RDN wallet -> 422 RDN_WALLET_RESTRICTED
      const rdnService = new AiIntakeService(
        aiRepo,
        {} as TransactionsService,
        {} as DebtsService,
        vi.fn().mockResolvedValue({
          status: 'supported',
          operation: 'expense',
          amount: 20000,
          walletId: RDN_WALLET_ID,
          categoryId: DANA_SISA_ID,
          partyId: null,
          occurredDate: null,
          dueDate: null,
          note: 'beli makan'
        }),
        async () => db
      );
      await expect(
        rdnService.ingest(OWNER_SPACE, OWNER_USER, {
          text: 'makan pakai rdn',
          mode: 'preview',
          sourceChannel: 'web'
        })
      ).rejects.toMatchObject({ code: ErrorCodes.RDN_WALLET_RESTRICTED, statusCode: 422 });

      // 3. Blocked wallet -> 422 WALLET_BLOCKED
      const blockedService = new AiIntakeService(
        aiRepo,
        {} as TransactionsService,
        {} as DebtsService,
        vi.fn().mockResolvedValue({
          status: 'supported',
          operation: 'expense',
          amount: 20000,
          walletId: BLOCKED_WALLET_ID,
          categoryId: DANA_SISA_ID,
          partyId: null,
          occurredDate: null,
          dueDate: null,
          note: 'beli makan'
        }),
        async () => db
      );
      await expect(
        blockedService.ingest(OWNER_SPACE, OWNER_USER, {
          text: 'makan pakai old',
          mode: 'preview',
          sourceChannel: 'web'
        })
      ).rejects.toMatchObject({ code: ErrorCodes.WALLET_BLOCKED, statusCode: 422 });
    });
  });
});
