import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { AiIntakeService } from '../../src/modules/ai-intake/service';
import { AssetsService } from '../../src/modules/assets/service';
import { DebtsService } from '../../src/modules/debts/service';
import { InternalJobsService } from '../../src/modules/internal-jobs/service';
import { NotificationsService } from '../../src/modules/notifications/service';
import { SummariesService } from '../../src/modules/summaries/service';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';

function createTestHarness() {
  const debtsService = {
    listParties: vi.fn(),
    createParty: vi.fn(),
    updateParty: vi.fn(),
    listPartyContracts: vi.fn(),
    listEvents: vi.fn(),
    createEvent: vi.fn()
  } as unknown as DebtsService;

  const assetsService = {
    listHoldings: vi.fn(),
    listTrades: vi.fn(),
    createTrade: vi.fn()
  } as unknown as AssetsService;

  const summariesService = {
    getMonthlySummary: vi.fn()
  } as unknown as SummariesService;

  const notificationsService = {
    listNotifications: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn()
  } as unknown as NotificationsService;

  const aiIntakeService = {
    ingest: vi.fn()
  } as unknown as AiIntakeService;

  const internalJobsService = {
    runMonthEndReset: vi.fn(),
    runDailyWib: vi.fn()
  } as unknown as InternalJobsService;

  const app = createApp({
    tokenVerifier: async (token) => {
      if (token === 'owner-jwt') return { id: UUID_1, email: 'owner@example.com' };
      if (token === 'member-jwt') return { id: UUID_2, email: 'member@example.com' };
      if (token === 'suspended-jwt') return { id: UUID_3, email: 'suspended@example.com' };
      return null;
    },
    apiKeyVerifier: async (key) => {
      if (key === 'fkr_live_valid_member_key') return { id: UUID_2, email: 'member@example.com' };
      return null;
    },
    cronSecretProvider: () => 'super-secret-cron-token-value',
    spaceMembershipLoader: async (userId) => {
      if (userId === UUID_1) return { spaceId: UUID_3, role: 'owner', status: 'active', ownerTier: 'pro' };
      if (userId === UUID_2) return { spaceId: UUID_3, role: 'member', status: 'active', ownerTier: 'pro' };
      if (userId === UUID_3) return { spaceId: UUID_3, role: 'member', status: 'suspended', ownerTier: 'free' };
      return null;
    },
    services: {
      debtsService,
      assetsService,
      summariesService,
      notificationsService,
      aiIntakeService,
      internalJobsService
    }
  });

  return {
    app,
    debtsService,
    assetsService,
    summariesService,
    notificationsService,
    aiIntakeService,
    internalJobsService
  };
}

describe('Milestone 5 HTTP routes', () => {
  it('routes all 6 debt parties, contracts, and debt events endpoints cleanly', async () => {
    const { app, debtsService } = createTestHarness();

    (debtsService.listParties as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: UUID_4, name: 'Budi' }]);
    const listParties = await request(app).get('/api/v1/debt-parties').set('Authorization', 'Bearer member-jwt');
    expect(listParties.status).toBe(200);
    expect(listParties.body.data[0].name).toBe('Budi');

    (debtsService.createParty as ReturnType<typeof vi.fn>).mockResolvedValue({ id: UUID_4, name: 'Budi' });
    const createParty = await request(app)
      .post('/api/v1/debt-parties')
      .set('Authorization', 'Bearer member-jwt')
      .send({ name: 'Budi', contact: '0812' });
    expect(createParty.status).toBe(201);

    const memberPatchParty = await request(app)
      .patch(`/api/v1/debt-parties/${UUID_4}`)
      .set('Authorization', 'Bearer member-jwt')
      .send({ name: 'Budi Santoso' });
    expect(memberPatchParty.status).toBe(403);
    expect(memberPatchParty.body.error.code).toBe(ErrorCodes.OWNER_ROLE_REQUIRED);

    (debtsService.updateParty as ReturnType<typeof vi.fn>).mockResolvedValue({ id: UUID_4, name: 'Budi Santoso' });
    const ownerPatchParty = await request(app)
      .patch(`/api/v1/debt-parties/${UUID_4}`)
      .set('Authorization', 'Bearer owner-jwt')
      .send({ name: 'Budi Santoso' });
    expect(ownerPatchParty.status).toBe(200);

    (debtsService.listPartyContracts as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: UUID_1, direction: 'debt', remainingBalance: 100000 }
    ]);
    const contractsRes = await request(app)
      .get(`/api/v1/debt-parties/${UUID_4}/contracts?direction=debt&status=active`)
      .set('Authorization', 'Bearer member-jwt');
    expect(contractsRes.status).toBe(200);

    (debtsService.listEvents as ReturnType<typeof vi.fn>).mockResolvedValue({
      items: [{ id: UUID_1, kind: 'debt_repayment', amount: 50000 }],
      meta: { pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false } }
    });
    const listEvents = await request(app).get('/api/v1/debt-events').set('Authorization', 'Bearer member-jwt');
    expect(listEvents.status).toBe(200);
    expect(listEvents.body.meta.pagination.totalItems).toBe(1);

    (debtsService.createEvent as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: UUID_1,
      amount: 50000,
      allocations: []
    });
    const createEvent = await request(app).post('/api/v1/debt-events').set('Authorization', 'Bearer owner-jwt').send({
      partyId: UUID_4,
      kind: 'debt_repayment',
      walletId: UUID_1,
      expenseCategoryId: UUID_2,
      amount: 50000,
      occurredDate: '2026-11-30'
    });
    expect(createEvent.status).toBe(201);
  });

  it('routes asset holdings, asset trades, summaries, and notifications endpoints cleanly', async () => {
    const { app, assetsService, summariesService, notificationsService } = createTestHarness();

    (assetsService.listHoldings as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: UUID_4, symbol: 'BBCA' }]);
    const holdings = await request(app).get('/api/v1/asset-holdings').set('Authorization', 'Bearer member-jwt');
    expect(holdings.status).toBe(200);

    (assetsService.listTrades as ReturnType<typeof vi.fn>).mockResolvedValue({
      items: [{ id: UUID_4, side: 'buy' }],
      meta: { pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false } }
    });
    const trades = await request(app).get('/api/v1/asset-trades').set('Authorization', 'Bearer member-jwt');
    expect(trades.status).toBe(200);

    const memberTrade = await request(app).post('/api/v1/asset-trades').set('Authorization', 'Bearer member-jwt').send({
      side: 'buy',
      rdnWalletId: UUID_1,
      expenseCategoryId: UUID_2,
      assetType: 'stock',
      symbol: 'BBCA',
      name: 'Bank Central Asia',
      quantity: '100',
      totalAmount: 1000000,
      occurredDate: '2026-11-30'
    });
    expect(memberTrade.status).toBe(403);
    expect(memberTrade.body.error.code).toBe(ErrorCodes.OWNER_ROLE_REQUIRED);

    (assetsService.createTrade as ReturnType<typeof vi.fn>).mockResolvedValue({
      trade: { id: UUID_4 },
      holding: { id: UUID_1 }
    });
    const ownerTrade = await request(app).post('/api/v1/asset-trades').set('Authorization', 'Bearer owner-jwt').send({
      side: 'buy',
      rdnWalletId: UUID_1,
      expenseCategoryId: UUID_2,
      assetType: 'stock',
      symbol: 'BBCA',
      name: 'Bank Central Asia',
      quantity: '100',
      totalAmount: 1000000,
      occurredDate: '2026-11-30'
    });
    expect(ownerTrade.status).toBe(201);

    (summariesService.getMonthlySummary as ReturnType<typeof vi.fn>).mockResolvedValue({
      yearMonth: '2026-11',
      source: 'live',
      totalRegularIncome: 1000000
    });
    const summaryRes = await request(app).get('/api/v1/summaries/2026-11').set('Authorization', 'Bearer member-jwt');
    expect(summaryRes.status).toBe(200);
    expect(summaryRes.body.data.source).toBe('live');

    (notificationsService.listNotifications as ReturnType<typeof vi.fn>).mockResolvedValue({
      items: [{ notificationId: UUID_4, isRead: false }],
      meta: {
        pagination: { page: 1, limit: 20, totalItems: 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
        unreadCount: 1
      }
    });
    const notifList = await request(app)
      .get('/api/v1/notifications?isRead=false')
      .set('Authorization', 'Bearer suspended-jwt');
    expect(notifList.status).toBe(200);
    expect(notifList.body.meta.unreadCount).toBe(1);

    (notificationsService.markRead as ReturnType<typeof vi.fn>).mockResolvedValue({
      notificationId: UUID_4,
      isRead: true,
      readAt: '2026-11-30T10:00:00.000Z'
    });
    const markRead = await request(app)
      .patch(`/api/v1/notifications/${UUID_4}/read`)
      .set('Authorization', 'Bearer member-jwt');
    expect(markRead.status).toBe(200);

    (notificationsService.markAllRead as ReturnType<typeof vi.fn>).mockResolvedValue({ markedReadCount: 3 });
    const markAll = await request(app).post('/api/v1/notifications/read-all').set('Authorization', 'Bearer member-jwt');
    expect(markAll.status).toBe(200);
    expect(markAll.body.data.markedReadCount).toBe(3);
  });

  it('routes AI intake with Bearer JWT or X-Api-Key and enforces internal job X-Cron-Secret', async () => {
    const { app, aiIntakeService, internalJobsService } = createTestHarness();

    const invalidKey = await request(app)
      .post('/api/v1/ai/ingest')
      .set('X-Api-Key', 'wrong_key')
      .send({ text: 'Beli kopi 35rb', sourceChannel: 'telegram', mode: 'preview' });
    expect(invalidKey.status).toBe(401);
    expect(invalidKey.body.error.code).toBe(ErrorCodes.INVALID_API_KEY);

    const missingIdem = await request(app)
      .post('/api/v1/ai/ingest')
      .set('X-Api-Key', 'fkr_live_valid_member_key')
      .send({ text: 'Beli kopi 35rb', sourceChannel: 'telegram', mode: 'commit' });
    expect(missingIdem.status).toBe(400);
    expect(missingIdem.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);

    (aiIntakeService.ingest as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      statusCode: 200,
      data: { mode: 'preview', operation: 'expense', parsed: { amount: 35000 }, warnings: [] }
    });
    const previewRes = await request(app)
      .post('/api/v1/ai/ingest')
      .set('X-Api-Key', 'fkr_live_valid_member_key')
      .send({ text: 'Beli kopi 35rb', sourceChannel: 'telegram', mode: 'preview' });
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.data.mode).toBe('preview');

    (aiIntakeService.ingest as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new AppError(ErrorCodes.AI_AMBIGUOUS_INPUT, 422, 'Missing wallet', { missingFields: ['wallet'] })
    );
    const ambiguousRes = await request(app)
      .post('/api/v1/ai/ingest')
      .set('Authorization', 'Bearer owner-jwt')
      .send({ text: 'Beli kopi 35rb', sourceChannel: 'web', mode: 'preview' });
    expect(ambiguousRes.status).toBe(422);
    expect(ambiguousRes.body.error.code).toBe(ErrorCodes.AI_AMBIGUOUS_INPUT);

    (aiIntakeService.ingest as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      statusCode: 201,
      data: { mode: 'commit', operation: 'expense', resultEntityType: 'transaction', resultEntityId: UUID_4 }
    });
    const commitRes = await request(app).post('/api/v1/ai/ingest').set('X-Api-Key', 'fkr_live_valid_member_key').send({
      text: 'Beli kopi 35rb pakai BCA kategori Jajan',
      sourceChannel: 'telegram',
      mode: 'commit',
      idempotencyKey: 'tg:102938:5512'
    });
    expect(commitRes.status).toBe(201);

    // Internal cron jobs
    const badCron = await request(app).post('/api/internal/jobs/month-end-reset').set('X-Cron-Secret', 'wrong-secret');
    expect(badCron.status).toBe(401);
    expect(badCron.body.error.code).toBe(ErrorCodes.INVALID_CRON_SECRET);

    (internalJobsService.runMonthEndReset as ReturnType<typeof vi.fn>).mockResolvedValue({
      targetWibDate: '2026-11-29',
      skipped: true,
      reason: 'NOT_LAST_DAY_OF_WIB_MONTH'
    });
    const monthEndOk = await request(app)
      .post('/api/internal/jobs/month-end-reset')
      .set('X-Cron-Secret', 'super-secret-cron-token-value')
      .send({});
    expect(monthEndOk.status).toBe(200);
    expect(monthEndOk.body.data.skipped).toBe(true);

    (internalJobsService.runDailyWib as ReturnType<typeof vi.fn>).mockResolvedValue({
      targetWibDate: '2026-12-01',
      skipped: false,
      spacesProcessed: 1,
      spacesSucceeded: 1,
      spacesFailed: 0,
      nextCursorSpaceId: null
    });
    const dailyOk = await request(app)
      .post('/api/internal/jobs/daily-wib')
      .set('X-Cron-Secret', 'super-secret-cron-token-value')
      .send({ batchSize: 10 });
    expect(dailyOk.status).toBe(200);
    expect(dailyOk.body.data.spacesSucceeded).toBe(1);
  });
});
