import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { AppDb } from '../../src/db';
import { listCategoriesQuerySchema } from '../../src/modules/categories/schema';
import { PermissionsRepository } from '../../src/modules/permissions/repository';
import { PermissionsService } from '../../src/modules/permissions/service';
import { SpacesRepository } from '../../src/modules/spaces/repository';
import { SpacesService } from '../../src/modules/spaces/service';
import { listTransactionsQuerySchema } from '../../src/modules/transactions/schema';
import { WalletsRepository } from '../../src/modules/wallets/repository';
import { listWalletOpsQuerySchema, listWalletsQuerySchema } from '../../src/modules/wallets/schema';
import { SpaceGuardExecutor } from '../../src/shared/domain/spaceGuards';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';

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
const OWNER_USER_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER_USER_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_MEM_ID = '44444444-4444-4444-8444-444444444444';
const MEMBER_MEM_ID = '55555555-5555-4555-8555-555555555555';
const WALLET_A = '11111111-0000-4000-8000-00000000000a';
const WALLET_B = '11111111-0000-4000-8000-00000000000b';

describe('Milestone 3 PostgreSQL SQL, concurrency, and schema fixes', () => {
  it('compiles WalletsRepository.lockWalletsInOrder with IN ($1::uuid, $2::uuid) instead of broken ANY(record)', async () => {
    const repo = new WalletsRepository();
    const dialect = new PgDialect();
    let capturedSql = '';

    const tx = {
      execute: vi.fn(async (query) => {
        const compiled = dialect.sqlToQuery(query);
        capturedSql = compiled.sql;
        return [];
      })
    };

    await repo.lockWalletsInOrder(tx as never, SPACE_ID, [WALLET_B, WALLET_A, WALLET_A]);
    expect(capturedSql).toContain('WHERE space_id = $1 AND id IN ($2::uuid, $3::uuid)');
    expect(capturedSql).not.toContain('ANY(');
    expect(capturedSql).toContain('ORDER BY id ASC');
    expect(capturedSql).toContain('FOR UPDATE');
  });

  it('parses ?includeArchived=false as false and rejects non-existent calendar dates', () => {
    expect(listWalletsQuerySchema.parse({ includeArchived: 'false' }).includeArchived).toBe(false);
    expect(listWalletsQuerySchema.parse({ includeArchived: 'true' }).includeArchived).toBe(true);
    expect(listCategoriesQuerySchema.parse({ includeArchived: 'false' }).includeArchived).toBe(false);
    expect(listCategoriesQuerySchema.parse({ includeArchived: '0' }).includeArchived).toBe(false);

    expect(listWalletOpsQuerySchema.safeParse({ fromDate: '2026-02-30' }).success).toBe(false);
    expect(listTransactionsQuerySchema.safeParse({ toDate: '2026-04-31' }).success).toBe(false);
    expect(listTransactionsQuerySchema.safeParse({ fromDate: '2024-02-29' }).success).toBe(true);
  });

  it('SpacesService.transferOwnership demotes old Owner before promoting new Owner and skips unchanged statuses', async () => {
    const calls: Array<{ id: string; role: string; status: string }> = [];
    const repo = {
      lockSpaceRow: vi.fn().mockResolvedValue({ id: SPACE_ID }),
      listSpaceMembershipsCore: vi.fn().mockResolvedValue([
        {
          membershipId: OWNER_MEM_ID,
          userId: OWNER_USER_ID,
          email: 'owner@example.com',
          displayName: 'Owner',
          role: 'owner',
          status: 'active',
          joinedAt: new Date('2026-01-01T00:00:00Z'),
          planTier: 'pro'
        },
        {
          membershipId: MEMBER_MEM_ID,
          userId: MEMBER_USER_ID,
          email: 'member@example.com',
          displayName: 'Member',
          role: 'member',
          status: 'active',
          joinedAt: new Date('2026-01-02T00:00:00Z'),
          planTier: 'pro'
        }
      ]),
      deleteMemberPermissions: vi.fn().mockResolvedValue(undefined),
      findTierConfig: vi.fn().mockResolvedValue({ additionalWalletLimit: null, maxMembers: 10 }),
      listSpaceWalletsForTier: vi
        .fn()
        .mockResolvedValue([
          { id: WALLET_A, isDefault: true, status: 'active', createdAt: new Date('2026-01-01T00:00:00Z') }
        ]),
      updateSpaceOwner: vi.fn().mockResolvedValue(undefined),
      applyMembershipTierUpdate: vi.fn(async (_tx, id: string, role: string, status: string) => {
        calls.push({ id, role, status });
      }),
      updateWalletStatus: vi.fn().mockResolvedValue(undefined)
    } as unknown as SpacesRepository;

    const tx = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            where: vi.fn().mockResolvedValue([])
          }))
        }))
      }))
    };
    const db = {
      transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(tx))
    } as unknown as AppDb;

    const service = new SpacesService(repo, async () => db, ownerSpaceGuard);
    await service.transferOwnership(
      { spaceId: SPACE_ID, role: 'owner', status: 'active', ownerTier: 'pro' },
      { id: OWNER_USER_ID, email: 'owner@example.com' },
      { targetMembershipId: MEMBER_MEM_ID, confirmDowngrade: false }
    );

    expect(calls).toEqual([
      { id: OWNER_MEM_ID, role: 'member', status: 'active' },
      { id: MEMBER_MEM_ID, role: 'owner', status: 'active' }
    ]);
    expect(repo.updateWalletStatus).not.toHaveBeenCalled();
  });

  it('PermissionsService locks shared_spaces inside replaceMemberPermissions transaction', async () => {
    const repo = {
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      findMembershipInSpace: vi.fn().mockResolvedValue({
        id: MEMBER_MEM_ID,
        userId: MEMBER_USER_ID,
        role: 'member',
        status: 'active'
      }),
      findCategoriesByIdsInSpace: vi.fn().mockResolvedValue([{ id: WALLET_A, type: 'expense', status: 'active' }]),
      replaceGrants: vi.fn().mockResolvedValue(undefined)
    } as unknown as PermissionsRepository;

    const db = {
      transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb({}))
    } as unknown as AppDb;

    const service = new PermissionsService(repo, async () => db, ownerSpaceGuard);
    await service.replaceMemberPermissions(
      { spaceId: SPACE_ID, role: 'owner', status: 'active', ownerTier: 'pro' },
      { id: OWNER_USER_ID, email: 'owner@example.com' },
      MEMBER_MEM_ID,
      { categoryIds: [WALLET_A] }
    );

    expect(repo.lockSpaceRow).toHaveBeenCalledWith(expect.anything(), SPACE_ID);
    expect(repo.replaceGrants).toHaveBeenCalledTimes(1);
  });

  it('SpacesService.joinSpace maps unique violation 23505 to 409 USER_ALREADY_IN_SPACE', async () => {
    const pgUniqueErr = Object.assign(new Error('duplicate key'), { code: '23505' });
    const repo = {
      ensureUserExists: vi.fn().mockResolvedValue(undefined),
      lockUserRow: vi.fn().mockResolvedValue({ planTier: 'free' }),
      countRecentFailedInviteAttempts: vi.fn().mockResolvedValue(0),
      findInviteByHash: vi.fn().mockResolvedValue({
        id: 'inv-1',
        spaceId: SPACE_ID,
        status: 'active',
        expiresAt: new Date(Date.now() + 60_000)
      }),
      lockSpaceRow: vi.fn().mockResolvedValue(undefined),
      getSpaceOverview: vi.fn().mockResolvedValue({ id: SPACE_ID, name: 'Family', ownerTier: 'pro' }),
      findTierConfig: vi.fn().mockResolvedValue({ maxMembers: 10, additionalWalletLimit: null }),
      listSpaceMembershipsCore: vi.fn().mockResolvedValue([]),
      claimInviteAtomically: vi.fn().mockResolvedValue(true),
      createMemberMembership: vi.fn().mockRejectedValue(pgUniqueErr)
    } as unknown as SpacesRepository;

    const selectChain = {
      innerJoin: vi.fn(),
      where: vi.fn(() => ({
        limit: vi.fn().mockResolvedValue([])
      }))
    };
    selectChain.innerJoin.mockImplementation(() => selectChain);

    const txSelectMock = {
      select: vi.fn(() => ({
        from: vi.fn(() => selectChain)
      }))
    };

    const db = {
      ...txSelectMock,
      transaction: vi.fn(async (cb: (client: unknown) => Promise<unknown>) => cb(txSelectMock))
    } as unknown as AppDb;

    const service = new SpacesService(repo, async () => db);
    await expect(
      service.joinSpace({ id: MEMBER_USER_ID, email: 'm@example.com' }, { code: 'FKR-AAAA-BBBB' })
    ).rejects.toMatchObject({
      code: ErrorCodes.USER_ALREADY_IN_SPACE,
      statusCode: 409
    });
  });
});
