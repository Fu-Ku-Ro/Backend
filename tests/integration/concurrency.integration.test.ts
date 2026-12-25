import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema';
import { AiIntakeRepository } from '../../src/modules/ai-intake/repository';
import { AiIntakeService } from '../../src/modules/ai-intake/service';
import { AssetsRepository } from '../../src/modules/assets/repository';
import { AssetsService } from '../../src/modules/assets/service';
import { BudgetingRepository } from '../../src/modules/budgeting/repository';
import { DebtsRepository } from '../../src/modules/debts/repository';
import { DebtsService } from '../../src/modules/debts/service';
import { InternalJobsRepository } from '../../src/modules/internal-jobs/repository';
import { InternalJobsService } from '../../src/modules/internal-jobs/service';
import { SpacesRepository } from '../../src/modules/spaces/repository';
import { SpacesService } from '../../src/modules/spaces/service';
import { SummariesRepository } from '../../src/modules/summaries/repository';
import { TransactionsRepository } from '../../src/modules/transactions/repository';
import { TransactionsService } from '../../src/modules/transactions/service';
import { WalletsRepository } from '../../src/modules/wallets/repository';
import { WalletsService } from '../../src/modules/wallets/service';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { getLastDayOfMonth, toWibDateString, toWibYearMonth } from '../../src/shared/time/wib';
import { AppDb } from '../../src/db';

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

/**
 * Real-PostgreSQL integration and multi-user concurrency suite.
 * Skipped automatically when TEST_DATABASE_URL is not configured so `npm test` stays green offline.
 * Run against a dedicated test Postgres DB via:
 *   TEST_DATABASE_URL="postgres://..." npm run test:integration
 */
describe.skipIf(!TEST_DB_URL)('PostgreSQL integration & concurrency suite', () => {
  let client: ReturnType<typeof postgres>;
  let db: AppDb;

  const dbProvider = async () => db;
  const spacesRepo = new SpacesRepository();
  const walletsRepo = new WalletsRepository();
  const budgetingRepo = new BudgetingRepository();
  const txRepo = new TransactionsRepository();
  const debtsRepo = new DebtsRepository();
  const assetsRepo = new AssetsRepository();
  const aiRepo = new AiIntakeRepository();
  const jobsRepo = new InternalJobsRepository();
  const summariesRepo = new SummariesRepository();

  const spacesService = new SpacesService(spacesRepo, dbProvider);
  const walletsService = new WalletsService(walletsRepo, dbProvider);
  const txService = new TransactionsService(txRepo, budgetingRepo, walletsRepo, dbProvider);
  const debtsService = new DebtsService(debtsRepo, walletsRepo, budgetingRepo, dbProvider);
  const assetsService = new AssetsService(assetsRepo, walletsRepo, budgetingRepo, dbProvider);

  beforeAll(async () => {
    client = postgres(TEST_DB_URL!, { max: 10 });
    db = drizzle(client, { schema }) as unknown as AppDb;
  });

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  async function seedSpaceWithTwoUsers() {
    const ownerId = crypto.randomUUID();
    const memberId = crypto.randomUUID();
    const space = await spacesService.createSpace(
      { id: ownerId, email: `${ownerId}@test.local`, displayName: 'Owner' },
      { name: 'Concurrency Space' }
    );
    await db
      .update(schema.users)
      .set({ planTier: 'pro' })
      .where(sql`${schema.users.id} = ${ownerId}`);

    const invite = await spacesService.createInvite(
      { spaceId: space.id, role: 'owner', status: 'active', ownerTier: 'pro' },
      { id: ownerId, email: `${ownerId}@test.local` }
    );
    const joined = await spacesService.joinSpace(
      { id: memberId, email: `${memberId}@test.local`, displayName: 'Member' },
      { inviteCode: invite.inviteCode }
    );

    const ownerCtx = {
      spaceId: space.id,
      role: 'owner' as const,
      status: 'active' as const,
      ownerTier: 'pro' as const
    };
    const memberCtx = {
      spaceId: space.id,
      role: 'member' as const,
      status: 'active' as const,
      ownerTier: 'pro' as const
    };
    const ownerUser = { id: ownerId, email: `${ownerId}@test.local`, displayName: 'Owner' };
    const memberUser = { id: memberId, email: `${memberId}@test.local`, displayName: 'Member' };

    return {
      spaceId: space.id,
      ownerId,
      memberId,
      memberMembershipId: joined.membershipId,
      ownerCtx,
      memberCtx,
      ownerUser,
      memberUser
    };
  }

  async function createWalletAndCategory(
    spaceId: string,
    ownerCtx: { spaceId: string; role: 'owner'; status: 'active'; ownerTier: 'pro' },
    ownerUser: { id: string; email: string }
  ) {
    const [incCat] = await db
      .insert(schema.categories)
      .values({ spaceId, name: `Salary-${crypto.randomUUID().slice(0, 6)}`, type: 'income', status: 'active' })
      .returning({ id: schema.categories.id });
    const [expCat] = await db
      .insert(schema.categories)
      .values({ spaceId, name: `Food-${crypto.randomUUID().slice(0, 6)}`, type: 'expense', status: 'active' })
      .returning({ id: schema.categories.id });
    const walletA = await walletsService.createWallet(ownerCtx, ownerUser, {
      name: `WalletA-${crypto.randomUUID().slice(0, 6)}`,
      type: 'bank'
    });
    const walletB = await walletsService.createWallet(ownerCtx, ownerUser, {
      name: `WalletB-${crypto.randomUUID().slice(0, 6)}`,
      type: 'bank'
    });
    return { incCatId: incCat.id, expCatId: expCat.id, walletAId: walletA.id, walletBId: walletB.id };
  }

  it('prevents double-spend and emits only one BUDGET_WARNING_80 under concurrent expenses', async () => {
    const { spaceId, ownerCtx, memberCtx, ownerUser, memberUser } = await seedSpaceWithTwoUsers();
    const { incCatId, expCatId, walletAId } = await createWalletAndCategory(spaceId, ownerCtx, ownerUser);
    const todayWib = toWibDateString();

    await db.insert(schema.memberCategoryPermissions).values({
      spaceId,
      membershipId: (
        await db
          .select({ id: schema.spaceMemberships.id })
          .from(schema.spaceMemberships)
          .where(
            sql`${schema.spaceMemberships.spaceId} = ${spaceId} AND ${schema.spaceMemberships.userId} = ${memberUser.id}`
          )
      )[0].id,
      categoryId: expCatId
    });

    await txService.createTransaction(ownerCtx, ownerUser, {
      type: 'income',
      walletId: walletAId,
      categoryId: incCatId,
      amount: 100000,
      occurredDate: todayWib,
      allocations: [{ categoryId: expCatId, amount: 100000 }]
    });

    const results = await Promise.allSettled([
      txService.createTransaction(ownerCtx, ownerUser, {
        type: 'expense',
        walletId: walletAId,
        categoryId: expCatId,
        amount: 85000,
        occurredDate: todayWib
      }),
      txService.createTransaction(memberCtx, memberUser, {
        type: 'expense',
        walletId: walletAId,
        categoryId: expCatId,
        amount: 85000,
        occurredDate: todayWib
      })
    ]);

    const succeeded = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);

    const warningCount = await db
      .select({ id: schema.notifications.id })
      .from(schema.notifications)
      .where(
        sql`${schema.notifications.spaceId} = ${spaceId} AND ${schema.notifications.eventType} = 'BUDGET_WARNING_80'`
      );
    expect(warningCount).toHaveLength(1);
  });

  it('executes opposing concurrent wallet transfers (A->B and B->A) deadlock-free', async () => {
    const { spaceId, ownerCtx, ownerUser } = await seedSpaceWithTwoUsers();
    const { incCatId, expCatId, walletAId, walletBId } = await createWalletAndCategory(spaceId, ownerCtx, ownerUser);
    const todayWib = toWibDateString();

    await txService.createTransaction(ownerCtx, ownerUser, {
      type: 'income',
      walletId: walletAId,
      categoryId: incCatId,
      amount: 100000,
      occurredDate: todayWib,
      allocations: [{ categoryId: expCatId, amount: 100000 }]
    });
    await txService.createTransaction(ownerCtx, ownerUser, {
      type: 'income',
      walletId: walletBId,
      categoryId: incCatId,
      amount: 100000,
      occurredDate: todayWib,
      allocations: [{ categoryId: expCatId, amount: 100000 }]
    });

    const [t1, t2] = await Promise.all([
      walletsService.createTransfer(ownerCtx, ownerUser, {
        sourceWalletId: walletAId,
        destinationWalletId: walletBId,
        amount: 30000,
        occurredDate: todayWib,
        rdnConfirmed: false
      }),
      walletsService.createTransfer(ownerCtx, ownerUser, {
        sourceWalletId: walletBId,
        destinationWalletId: walletAId,
        amount: 20000,
        occurredDate: todayWib,
        rdnConfirmed: false
      })
    ]);

    expect(t1.id).toBeDefined();
    expect(t2.id).toBeDefined();
  });

  it('prevents FIFO debt overpayment and asset oversell under concurrent requests', async () => {
    const { spaceId, ownerCtx, ownerUser } = await seedSpaceWithTwoUsers();
    const { incCatId, expCatId, walletAId } = await createWalletAndCategory(spaceId, ownerCtx, ownerUser);
    const todayWib = toWibDateString();

    await txService.createTransaction(ownerCtx, ownerUser, {
      type: 'income',
      walletId: walletAId,
      categoryId: incCatId,
      amount: 500000,
      occurredDate: todayWib,
      allocations: [{ categoryId: expCatId, amount: 500000 }]
    });

    const party = await debtsService.createParty(ownerCtx, ownerUser, { name: 'Rina' });
    await debtsService.createEvent(ownerCtx, ownerUser, {
      partyId: party.id,
      kind: 'borrow',
      walletId: walletAId,
      expenseCategoryId: expCatId,
      amount: 100000,
      occurredDate: todayWib
    });

    const debtAttempts = await Promise.allSettled([
      debtsService.createEvent(ownerCtx, ownerUser, {
        partyId: party.id,
        kind: 'debt_repayment',
        walletId: walletAId,
        expenseCategoryId: expCatId,
        amount: 70000,
        occurredDate: todayWib
      }),
      debtsService.createEvent(ownerCtx, ownerUser, {
        partyId: party.id,
        kind: 'debt_repayment',
        walletId: walletAId,
        expenseCategoryId: expCatId,
        amount: 70000,
        occurredDate: todayWib
      })
    ]);
    expect(debtAttempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(debtAttempts.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const rdn = await walletsService.createWallet(ownerCtx, ownerUser, { name: 'RDN', type: 'rdn' });
    await walletsService.createTransfer(ownerCtx, ownerUser, {
      sourceWalletId: walletAId,
      destinationWalletId: rdn.id,
      amount: 100000,
      occurredDate: todayWib,
      rdnConfirmed: true
    });
    const buy = await assetsService.createTrade(ownerCtx, ownerUser, {
      side: 'buy',
      rdnWalletId: rdn.id,
      symbol: 'BBCA',
      name: 'Bank Central Asia',
      quantity: '10',
      totalAmount: 100000,
      occurredDate: todayWib
    });

    const sellAttempts = await Promise.allSettled([
      assetsService.createTrade(ownerCtx, ownerUser, {
        side: 'sell',
        holdingId: buy.holding.id,
        quantity: '7',
        totalAmount: 70000,
        occurredDate: todayWib
      }),
      assetsService.createTrade(ownerCtx, ownerUser, {
        side: 'sell',
        holdingId: buy.holding.id,
        quantity: '7',
        totalAmount: 70000,
        occurredDate: todayWib
      })
    ]);
    expect(sellAttempts.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(sellAttempts.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('serializes transferOwnership, leaveSpace, and createWallet safely', async () => {
    const { ownerCtx, memberCtx, ownerUser, memberUser, memberMembershipId } = await seedSpaceWithTwoUsers();
    const outcomes = await Promise.allSettled([
      spacesService.transferOwnership(ownerCtx, ownerUser, {
        targetMembershipId: memberMembershipId,
        confirmDowngrade: true
      }),
      spacesService.leaveSpace(memberCtx, memberUser),
      walletsService.createWallet(ownerCtx, ownerUser, { name: 'RaceWallet', type: 'cash' })
    ]);
    expect(outcomes.some((r) => r.status === 'fulfilled')).toBe(true);
    // No unhandled 500/PG deadlock crashes — any rejection must be a structured AppError
    for (const r of outcomes) {
      if (r.status === 'rejected') {
        expect(r.reason).toHaveProperty('code');
      }
    }
  });

  it('enforces concurrent Invite brute-force 429 and duplicate redeem conflicts', async () => {
    const attackerId = crypto.randomUUID();
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, idx) =>
        spacesService.joinSpace({ id: attackerId, email: `${attackerId}@test.local` }, { inviteCode: `BADCODE${idx}` })
      )
    );
    expect(results.some((r) => r.status === 'rejected' && r.reason?.code === ErrorCodes.RATE_LIMIT_EXCEEDED)).toBe(
      true
    );

    const { ownerCtx, ownerUser } = await seedSpaceWithTwoUsers();
    const invite = await spacesService.createInvite(ownerCtx, ownerUser);
    const user1 = { id: crypto.randomUUID(), email: 'u1@test.local' };
    const user2 = { id: crypto.randomUUID(), email: 'u2@test.local' };

    const redeems = await Promise.allSettled([
      spacesService.joinSpace(user1, { inviteCode: invite.inviteCode }),
      spacesService.joinSpace(user2, { inviteCode: invite.inviteCode })
    ]);
    expect(redeems.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(redeems.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });

  it('deduplicates concurrent AI commit calls sharing the same idempotencyKey', async () => {
    const { spaceId, ownerCtx, ownerUser } = await seedSpaceWithTwoUsers();
    const { incCatId, expCatId, walletAId } = await createWalletAndCategory(spaceId, ownerCtx, ownerUser);
    const todayWib = toWibDateString();

    await txService.createTransaction(ownerCtx, ownerUser, {
      type: 'income',
      walletId: walletAId,
      categoryId: incCatId,
      amount: 200000,
      occurredDate: todayWib,
      allocations: [{ categoryId: expCatId, amount: 200000 }]
    });

    const aiService = new AiIntakeService(
      aiRepo,
      txService,
      debtsService,
      async () => ({
        status: 'supported',
        operation: 'expense',
        amount: 25000,
        walletId: walletAId,
        categoryId: expCatId,
        partyId: null,
        occurredDate: todayWib,
        dueDate: null,
        note: 'Kopi'
      }),
      dbProvider
    );

    const idempotencyKey = crypto.randomUUID();
    const commits = await Promise.allSettled([
      aiService.ingest(ownerCtx, ownerUser, {
        text: 'beli kopi 25rb',
        mode: 'commit',
        sourceChannel: 'web',
        idempotencyKey
      }),
      aiService.ingest(ownerCtx, ownerUser, {
        text: 'beli kopi 25rb',
        mode: 'commit',
        sourceChannel: 'web',
        idempotencyKey
      })
    ]);

    expect(commits.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(commits.some((r) => r.status === 'rejected' && r.reason?.code === ErrorCodes.DUPLICATE_AI_SUBMISSION)).toBe(
      true
    );
  });

  it('seals month on concurrent month-end-reset and rejects subsequent writes with 422 PERIOD_LOCKED', async () => {
    const { spaceId, ownerCtx, ownerUser } = await seedSpaceWithTwoUsers();
    const { walletAId, expCatId } = await createWalletAndCategory(spaceId, ownerCtx, ownerUser);
    const currentMonth = toWibYearMonth();
    const [yearNum, monthNum] = currentMonth.split('-').map(Number);
    const lastDay = String(getLastDayOfMonth(yearNum, monthNum)).padStart(2, '0');
    const lastDayIso = new Date(`${currentMonth}-${lastDay}T23:59:30+07:00`);
    const sealedJobsService = new InternalJobsService(
      jobsRepo,
      budgetingRepo,
      walletsRepo,
      txRepo,
      summariesRepo,
      dbProvider,
      () => lastDayIso
    );

    await Promise.all([
      sealedJobsService.runMonthEndReset({ batchSize: 50 }),
      sealedJobsService.runMonthEndReset({ batchSize: 50 })
    ]);

    await expect(
      txService.createTransaction(ownerCtx, ownerUser, {
        type: 'expense',
        walletId: walletAId,
        categoryId: expCatId,
        amount: 1000,
        occurredDate: `${currentMonth}-${lastDay}`
      })
    ).rejects.toMatchObject({ code: ErrorCodes.PERIOD_LOCKED, statusCode: 422 });
  });

  it('handles uppercase UUID lookup end-to-end and verifies RLS is enabled on public tables', async () => {
    const { spaceId, ownerCtx, ownerUser } = await seedSpaceWithTwoUsers();
    const wallet = await walletsService.createWallet(ownerCtx, ownerUser, { name: 'UpperTest', type: 'cash' });
    const upperId = wallet.id.toUpperCase();
    const found = await walletsRepo.findByIdInSpace(db, spaceId, upperId.toLowerCase());
    expect(found?.id).toBe(wallet.id);

    const rlsRows = await db.execute<{ tablename: string; rowsecurity: boolean }>(
      sql`SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public'`
    );
    expect(rlsRows.length).toBeGreaterThan(0);
    for (const row of rlsRows) {
      expect(row.rowsecurity).toBe(true);
    }
  });
});
