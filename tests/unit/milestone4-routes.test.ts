import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { BudgetingService } from '../../src/modules/budgeting/service';
import { RecurringService } from '../../src/modules/recurring/service';
import { TransactionsService } from '../../src/modules/transactions/service';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';
const UUID_5 = '55555555-5555-4555-8555-555555555555';

function createTestHarness() {
  const budgetingService = {
    getBudgets: vi.fn(),
    listRules: vi.fn(),
    createOrScheduleRule: vi.fn(),
    cancelScheduledRule: vi.fn()
  } as unknown as BudgetingService;

  const transactionsService = {
    listTransactions: vi.fn(),
    getTransactionById: vi.fn(),
    createTransaction: vi.fn(),
    updateTransaction: vi.fn(),
    deleteTransaction: vi.fn()
  } as unknown as TransactionsService;

  const recurringService = {
    listSchedules: vi.fn(),
    createSchedule: vi.fn(),
    updateSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
    listLogs: vi.fn(),
    retryLog: vi.fn()
  } as unknown as RecurringService;

  const app = createApp({
    tokenVerifier: async (token) => {
      if (token === 'owner-jwt') return { id: UUID_1, email: 'owner@example.com' };
      if (token === 'member-jwt') return { id: UUID_2, email: 'member@example.com' };
      if (token === 'suspended-jwt') return { id: UUID_3, email: 'suspended@example.com' };
      return null;
    },
    spaceMembershipLoader: async (userId) => {
      if (userId === UUID_1) {
        return { spaceId: UUID_3, role: 'owner', status: 'active', ownerTier: 'pro' };
      }
      if (userId === UUID_2) {
        return { spaceId: UUID_3, role: 'member', status: 'active', ownerTier: 'pro' };
      }
      if (userId === UUID_3) {
        return { spaceId: UUID_3, role: 'member', status: 'suspended', ownerTier: 'free' };
      }
      return null;
    },
    services: {
      budgetingService,
      transactionsService,
      recurringService
    }
  });

  return { app, budgetingService, transactionsService, recurringService };
}

describe('Milestone 4 HTTP routes: budgeting, transactions, and recurring', () => {
  it('enforces auth, membership, and suspended read-only guards across Milestone 4 endpoints', async () => {
    const { app, budgetingService } = createTestHarness();

    const unauth = await request(app).get('/api/v1/budgets');
    expect(unauth.status).toBe(401);

    const suspendedWrite = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', 'Bearer suspended-jwt')
      .send({
        type: 'expense',
        walletId: UUID_1,
        categoryId: UUID_2,
        amount: 25000,
        occurredDate: '2026-11-30',
        note: 'Beli kopi'
      });
    expect(suspendedWrite.status).toBe(403);
    expect(suspendedWrite.body.error.code).toBe(ErrorCodes.MEMBER_SUSPENDED_READ_ONLY);

    (budgetingService.getBudgets as ReturnType<typeof vi.fn>).mockResolvedValue({
      yearMonth: '2026-11',
      isClosedMonth: false,
      danaSisa: {
        categoryId: UUID_4,
        openingBalance: 100000,
        allocatedInMonth: 50000,
        rolloverInAmount: 0,
        spentInMonth: 25000,
        remainingBalance: 125000,
        usagePct: 16.67
      },
      categories: []
    });

    const suspendedRead = await request(app)
      .get('/api/v1/budgets?yearMonth=2026-11')
      .set('Authorization', 'Bearer suspended-jwt');
    expect(suspendedRead.status).toBe(200);
    expect(suspendedRead.body.data.yearMonth).toBe('2026-11');
  });

  it('routes budgeting and budgeting-rules endpoints with owner-only writes and 100% sum check', async () => {
    const { app, budgetingService } = createTestHarness();

    (budgetingService.listRules as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: UUID_4,
        incomeCategoryId: UUID_1,
        status: 'active',
        effectiveMonth: '2026-11',
        lines: [
          { expenseCategoryId: UUID_2, categoryName: 'Needs', percentage: 60 },
          { expenseCategoryId: UUID_3, categoryName: 'Wants', percentage: 40 }
        ]
      }
    ]);

    const listRes = await request(app)
      .get('/api/v1/budgeting-rules?status=active')
      .set('Authorization', 'Bearer member-jwt');
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);

    const memberCreateRule = await request(app)
      .post('/api/v1/budgeting-rules')
      .set('Authorization', 'Bearer member-jwt')
      .send({
        incomeCategoryId: UUID_1,
        lines: [{ expenseCategoryId: UUID_2, percentage: 100 }]
      });
    expect(memberCreateRule.status).toBe(403);
    expect(memberCreateRule.body.error.code).toBe(ErrorCodes.OWNER_ROLE_REQUIRED);

    (budgetingService.createOrScheduleRule as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AppError(ErrorCodes.BUDGET_RULE_SUM_INVALID, 400, 'Sum must equal 100')
    );

    const invalidSumRes = await request(app)
      .post('/api/v1/budgeting-rules')
      .set('Authorization', 'Bearer owner-jwt')
      .send({
        incomeCategoryId: UUID_1,
        lines: [
          { expenseCategoryId: UUID_2, percentage: 50 },
          { expenseCategoryId: UUID_3, percentage: 30 }
        ]
      });
    expect(invalidSumRes.status).toBe(400);
    expect(invalidSumRes.body.error.code).toBe(ErrorCodes.BUDGET_RULE_SUM_INVALID);

    (budgetingService.createOrScheduleRule as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: UUID_4,
      incomeCategoryId: UUID_1,
      status: 'active',
      effectiveMonth: '2026-11',
      lines: [
        { expenseCategoryId: UUID_2, categoryName: 'Needs', percentage: 60 },
        { expenseCategoryId: UUID_3, categoryName: 'Wants', percentage: 40 }
      ]
    });

    const createRes = await request(app)
      .post('/api/v1/budgeting-rules')
      .set('Authorization', 'Bearer owner-jwt')
      .send({
        incomeCategoryId: UUID_1,
        lines: [
          { expenseCategoryId: UUID_2, percentage: 60 },
          { expenseCategoryId: UUID_3, percentage: 40 }
        ]
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.data.status).toBe('active');

    (budgetingService.cancelScheduledRule as ReturnType<typeof vi.fn>).mockResolvedValue({
      deleted: true,
      id: UUID_5
    });

    const cancelRes = await request(app)
      .delete('/api/v1/budgeting-rules/scheduled')
      .set('Authorization', 'Bearer owner-jwt');
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data).toEqual({ deleted: true, id: UUID_5 });
  });

  it('validates and dispatches all 5 transaction endpoints and error codes', async () => {
    const { app, transactionsService } = createTestHarness();

    (transactionsService.listTransactions as ReturnType<typeof vi.fn>).mockResolvedValue({
      items: [{ id: UUID_4, type: 'expense', amount: 50000 }],
      meta: {
        pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false }
      }
    });

    const listRes = await request(app)
      .get('/api/v1/transactions?page=1&limit=20&type=expense&sortBy=occurredDate&sortOrder=desc')
      .set('Authorization', 'Bearer member-jwt');
    expect(listRes.status).toBe(200);
    expect(listRes.body.meta.pagination.totalItems).toBe(1);

    (transactionsService.getTransactionById as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: UUID_4,
      type: 'income',
      amount: 1000000,
      allocations: [{ categoryId: UUID_2, amount: 1000000, allocationKind: 'manual' }]
    });

    const detailRes = await request(app)
      .get(`/api/v1/transactions/${UUID_4}`)
      .set('Authorization', 'Bearer member-jwt');
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.data.allocations).toHaveLength(1);

    // Reject missing ocrSubmissionKey when source = 'ocr'
    const badOcr = await request(app).post('/api/v1/transactions').set('Authorization', 'Bearer member-jwt').send({
      type: 'expense',
      walletId: UUID_1,
      categoryId: UUID_2,
      amount: 75000,
      occurredDate: '2026-11-30',
      note: 'Beli obat',
      source: 'ocr'
    });
    expect(badOcr.status).toBe(400);
    expect(badOcr.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);

    // Duplicate OCR key propagation
    (transactionsService.createTransaction as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AppError(ErrorCodes.DUPLICATE_OCR_SUBMISSION, 409, 'Duplicate OCR submission key')
    );

    const dupOcr = await request(app).post('/api/v1/transactions').set('Authorization', 'Bearer member-jwt').send({
      type: 'expense',
      walletId: UUID_1,
      categoryId: UUID_2,
      amount: 75000,
      occurredDate: '2026-11-30',
      note: 'Beli obat',
      source: 'ocr',
      ocrSubmissionKey: 'scan-9b1deb4d-3b7d'
    });
    expect(dupOcr.status).toBe(409);
    expect(dupOcr.body.error.code).toBe(ErrorCodes.DUPLICATE_OCR_SUBMISSION);

    // Created expense
    (transactionsService.createTransaction as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      id: UUID_4,
      type: 'expense',
      amount: 75000,
      walletBalance: 925000,
      categoryRemainingBalance: 425000
    });

    const createdRes = await request(app)
      .post('/api/v1/transactions')
      .set('Authorization', 'Bearer owner-jwt')
      .send({
        type: 'income',
        walletId: UUID_1,
        categoryId: UUID_2,
        amount: 1000000,
        occurredDate: '2026-11-30',
        note: 'Bonus',
        source: 'manual',
        allocations: [{ categoryId: UUID_3, amount: 1000000 }]
      });
    expect(createdRes.status).toBe(201);

    // Patch tx (reject empty patch body via Zod)
    const emptyPatch = await request(app)
      .patch(`/api/v1/transactions/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt')
      .send({});
    expect(emptyPatch.status).toBe(400);

    (transactionsService.updateTransaction as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: UUID_4,
      amount: 80000
    });
    const patchRes = await request(app)
      .patch(`/api/v1/transactions/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt')
      .send({ amount: 80000 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.amount).toBe(80000);

    (transactionsService.deleteTransaction as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AppError(ErrorCodes.REVERSAL_NEGATIVE_BALANCE, 422, 'Reversal would produce negative balance')
    );
    const badDelete = await request(app)
      .delete(`/api/v1/transactions/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt');
    expect(badDelete.status).toBe(422);
    expect(badDelete.body.error.code).toBe(ErrorCodes.REVERSAL_NEGATIVE_BALANCE);

    (transactionsService.deleteTransaction as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      deleted: true,
      id: UUID_4
    });
    const deleteRes = await request(app)
      .delete(`/api/v1/transactions/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt');
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.body.data).toEqual({ deleted: true, id: UUID_4 });
  });

  it('validates and dispatches all 6 recurring schedule and log endpoints', async () => {
    const { app, recurringService } = createTestHarness();

    (recurringService.listSchedules as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: UUID_4, purpose: 'fixed_expense', frequency: 'monthly', dayOfMonth: 31, status: 'active' }
    ]);
    const listSchedules = await request(app)
      .get('/api/v1/recurring-schedules?status=active')
      .set('Authorization', 'Bearer member-jwt');
    expect(listSchedules.status).toBe(200);
    expect(listSchedules.body.data).toHaveLength(1);

    // Owner-only write check
    const memberCreate = await request(app)
      .post('/api/v1/recurring-schedules')
      .set('Authorization', 'Bearer member-jwt')
      .send({
        purpose: 'fixed_expense',
        frequency: 'monthly',
        walletId: UUID_1,
        categoryId: UUID_2,
        amount: 350000,
        dayOfMonth: 31,
        startDate: '2026-12-01'
      });
    expect(memberCreate.status).toBe(403);

    (recurringService.createSchedule as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: UUID_4,
      purpose: 'fixed_expense',
      frequency: 'monthly',
      nextRunDate: '2026-12-31'
    });
    const createSchedule = await request(app)
      .post('/api/v1/recurring-schedules')
      .set('Authorization', 'Bearer owner-jwt')
      .send({
        purpose: 'fixed_expense',
        frequency: 'monthly',
        walletId: UUID_1,
        categoryId: UUID_2,
        amount: 350000,
        dayOfMonth: 31,
        startDate: '2026-12-01',
        endDate: null,
        note: 'Internet bill'
      });
    expect(createSchedule.status).toBe(201);
    expect(createSchedule.body.data.nextRunDate).toBe('2026-12-31');

    (recurringService.updateSchedule as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: UUID_4,
      status: 'paused'
    });
    const patchSchedule = await request(app)
      .patch(`/api/v1/recurring-schedules/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt')
      .send({ status: 'paused' });
    expect(patchSchedule.status).toBe(200);
    expect(patchSchedule.body.data.status).toBe('paused');

    (recurringService.deleteSchedule as ReturnType<typeof vi.fn>).mockResolvedValue({
      deleted: true,
      id: UUID_4
    });
    const deleteSchedule = await request(app)
      .delete(`/api/v1/recurring-schedules/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt');
    expect(deleteSchedule.status).toBe(200);
    expect(deleteSchedule.body.data).toEqual({ deleted: true, id: UUID_4 });

    // Make sure /logs does NOT collide with /:scheduleId
    (recurringService.listLogs as ReturnType<typeof vi.fn>).mockResolvedValue({
      items: [{ id: UUID_5, scheduleId: UUID_4, status: 'failed' }],
      meta: {
        pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false }
      }
    });
    const logsRes = await request(app)
      .get('/api/v1/recurring-schedules/logs?status=failed')
      .set('Authorization', 'Bearer member-jwt');
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.data[0].status).toBe('failed');
    expect(logsRes.body.meta.pagination.totalItems).toBe(1);

    (recurringService.retryLog as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AppError(ErrorCodes.RECURRING_RETRY_NOT_FAILED, 409, 'Only failed logs can be retried')
    );
    const retryConflict = await request(app)
      .post(`/api/v1/recurring-schedules/logs/${UUID_5}/retry`)
      .set('Authorization', 'Bearer owner-jwt');
    expect(retryConflict.status).toBe(409);
    expect(retryConflict.body.error.code).toBe(ErrorCodes.RECURRING_RETRY_NOT_FAILED);

    (recurringService.retryLog as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      log: { id: UUID_5, status: 'manually_retried' },
      transaction: { id: UUID_4, amount: 350000 }
    });
    const retryOk = await request(app)
      .post(`/api/v1/recurring-schedules/logs/${UUID_5}/retry`)
      .set('Authorization', 'Bearer owner-jwt');
    expect(retryOk.status).toBe(200);
    expect(retryOk.body.data.log.status).toBe('manually_retried');
  });
});
