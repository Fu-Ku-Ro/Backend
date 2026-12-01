import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import { AuthService } from '../../src/modules/auth/service';
import { CategoriesService } from '../../src/modules/categories/service';
import { PermissionsService } from '../../src/modules/permissions/service';
import { SpacesService } from '../../src/modules/spaces/service';
import { WalletsService } from '../../src/modules/wallets/service';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

function createTestHarness() {
  const authService = {
    getMe: vi.fn(),
    updateMe: vi.fn(),
    registerFcmToken: vi.fn(),
    unregisterFcmToken: vi.fn(),
    listApiKeys: vi.fn(),
    createApiKey: vi.fn(),
    revokeApiKey: vi.fn()
  } as unknown as AuthService;

  const spacesService = {
    createSpace: vi.fn(),
    getSpace: vi.fn(),
    renameSpace: vi.fn(),
    joinSpace: vi.fn(),
    leaveSpace: vi.fn(),
    listMembers: vi.fn(),
    removeMember: vi.fn(),
    transferOwnership: vi.fn(),
    createInvite: vi.fn(),
    listInvites: vi.fn(),
    revokeInvite: vi.fn()
  } as unknown as SpacesService;

  const permissionsService = {
    getMemberPermissions: vi.fn(),
    replaceMemberPermissions: vi.fn()
  } as unknown as PermissionsService;

  const walletsService = {
    listWallets: vi.fn(),
    createWallet: vi.fn(),
    updateWallet: vi.fn(),
    archiveWallet: vi.fn(),
    listTransfers: vi.fn(),
    createTransfer: vi.fn(),
    listAdjustments: vi.fn(),
    createAdjustment: vi.fn()
  } as unknown as WalletsService;

  const categoriesService = {
    listCategories: vi.fn(),
    createCategory: vi.fn(),
    updateCategory: vi.fn(),
    archiveCategory: vi.fn()
  } as unknown as CategoriesService;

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
      authService,
      spacesService,
      permissionsService,
      walletsService,
      categoriesService
    }
  });

  return {
    app,
    authService,
    spacesService,
    permissionsService,
    walletsService,
    categoriesService
  };
}

describe('Milestone 3 REST routes, Zod boundary validation, and guards', () => {
  it('mounts /api/v1/me profile and Personal API Key routes cleanly (JWT only)', async () => {
    const { app, authService } = createTestHarness();
    vi.mocked(authService.getMe).mockResolvedValue({
      id: UUID_1,
      email: 'owner@example.com',
      displayName: 'Riyan',
      photoUrl: null,
      planTier: 'pro',
      notificationPreferences: { budgetWarnings: true, debtReminders: true, push: true },
      spaceMembership: null
    });

    const unauth = await request(app).get('/api/v1/me');
    expect(unauth.status).toBe(401);

    const meRes = await request(app).get('/api/v1/me').set('Authorization', 'Bearer owner-jwt');
    expect(meRes.status).toBe(200);
    expect(meRes.body.success).toBe(true);

    vi.mocked(authService.createApiKey).mockResolvedValue({
      id: UUID_2,
      name: 'Telegram Bot',
      apiKey: 'fkr_live_123456',
      keyPrefix: 'fkr_live_123',
      scopes: ['ai:ingest'],
      createdAt: '2026-11-30T14:00:00.000Z'
    });

    const keyRes = await request(app)
      .post('/api/v1/me/api-keys')
      .set('Authorization', 'Bearer owner-jwt')
      .send({ name: 'Telegram Bot' });
    expect(keyRes.status).toBe(201);
    expect(keyRes.body.data.apiKey).toBe('fkr_live_123456');

    const badKeyRes = await request(app)
      .post('/api/v1/me/api-keys')
      .set('Authorization', 'Bearer owner-jwt')
      .send({ name: '', extraField: true });
    expect(badKeyRes.status).toBe(400);
    expect(badKeyRes.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('enforces Owner-only space mutations, suspended read-only writes, and permissions routes', async () => {
    const { app, spacesService, permissionsService } = createTestHarness();

    const suspendedRename = await request(app)
      .patch('/api/v1/space')
      .set('Authorization', 'Bearer suspended-jwt')
      .send({ name: 'New Name' });
    expect(suspendedRename.status).toBe(403);
    expect(suspendedRename.body.error.code).toBe(ErrorCodes.MEMBER_SUSPENDED_READ_ONLY);

    const memberRename = await request(app)
      .patch('/api/v1/space')
      .set('Authorization', 'Bearer member-jwt')
      .send({ name: 'New Name' });
    expect(memberRename.status).toBe(403);
    expect(memberRename.body.error.code).toBe(ErrorCodes.OWNER_ROLE_REQUIRED);

    vi.mocked(spacesService.leaveSpace).mockRejectedValue(
      new AppError(ErrorCodes.OWNER_LEAVE_REQUIRES_TRANSFER, 422, 'Owner must transfer first')
    );
    const ownerLeave = await request(app).post('/api/v1/space/leave').set('Authorization', 'Bearer owner-jwt');
    expect(ownerLeave.status).toBe(422);
    expect(ownerLeave.body.error.code).toBe(ErrorCodes.OWNER_LEAVE_REQUIRES_TRANSFER);

    vi.mocked(permissionsService.replaceMemberPermissions).mockResolvedValue({
      membershipId: UUID_2,
      categoryIds: [UUID_3]
    });
    const permsRes = await request(app)
      .patch(`/api/v1/space/members/${UUID_2}/permissions`)
      .set('Authorization', 'Bearer owner-jwt')
      .send({ categoryIds: [UUID_3] });
    expect(permsRes.status).toBe(200);
    expect(permsRes.body.data.categoryIds).toEqual([UUID_3]);
  });

  it('validates wallets, transfers (RDN & distinct checks), reconciliations, and categories', async () => {
    const { app, walletsService, categoriesService } = createTestHarness();

    const invalidWalletType = await request(app)
      .post('/api/v1/wallets')
      .set('Authorization', 'Bearer owner-jwt')
      .send({ name: 'Card', type: 'credit' });
    expect(invalidWalletType.status).toBe(400);
    expect(invalidWalletType.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);

    vi.mocked(walletsService.createTransfer).mockRejectedValue(
      new AppError(ErrorCodes.RDN_CONFIRMATION_REQUIRED, 400, 'RDN confirmation required')
    );
    const unconfirmedRdn = await request(app)
      .post('/api/v1/wallet-transfers')
      .set('Authorization', 'Bearer owner-jwt')
      .send({
        sourceWalletId: UUID_1,
        destWalletId: UUID_2,
        amount: 500000,
        occurredDate: '2026-11-30',
        rdnConfirmed: false
      });
    expect(unconfirmedRdn.status).toBe(400);
    expect(unconfirmedRdn.body.error.code).toBe(ErrorCodes.RDN_CONFIRMATION_REQUIRED);

    vi.mocked(walletsService.createAdjustment).mockResolvedValue({
      id: UUID_3,
      walletId: UUID_1,
      previousBalance: 100000,
      targetBalance: 250000,
      deltaAmount: 150000,
      occurredDate: '2026-11-30',
      occurredAt: '2026-11-30T10:00:00.000Z',
      note: 'Reconcile',
      createdBy: UUID_1,
      createdAt: '2026-11-30T10:00:00.000Z'
    });
    const adjRes = await request(app)
      .post('/api/v1/wallet-balance-adjustments')
      .set('Authorization', 'Bearer owner-jwt')
      .send({
        walletId: UUID_1,
        targetBalance: 250000,
        occurredDate: '2026-11-30',
        note: 'Reconcile'
      });
    expect(adjRes.status).toBe(201);
    expect(adjRes.body.data.deltaAmount).toBe(150000);

    vi.mocked(categoriesService.archiveCategory).mockRejectedValue(
      new AppError(ErrorCodes.SYSTEM_CATEGORY_PROTECTED, 422, 'Dana Sisa cannot be archived')
    );
    const archiveDanaSisa = await request(app)
      .post(`/api/v1/categories/${UUID_1}/archive`)
      .set('Authorization', 'Bearer owner-jwt');
    expect(archiveDanaSisa.status).toBe(422);
    expect(archiveDanaSisa.body.error.code).toBe(ErrorCodes.SYSTEM_CATEGORY_PROTECTED);
  });
});
