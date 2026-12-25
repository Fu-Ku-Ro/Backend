import { getDb } from '../../config/db';
import { AppDb, DbExecutor } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolation } from '../../shared/errors/pgErrors';
import { buildPaginationMeta, PaginationMeta } from '../../shared/http/response';
import {
  assertSafeIdrSum,
  computeFifoAllocations,
  hasValidDanaSisaNote,
  shouldTriggerBudgetWarning
} from '../../shared/money/idr';
import {
  dispatchFcmBestEffort,
  insertBudgetWarningNotificationInTx,
  PersistedSpaceNotification
} from '../../shared/notifications/dispatcher';
import { assertDateInOpenWibMonth, isOverdueWib, toWibDateString } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { BudgetingRepository } from '../budgeting/repository';
import { TransactionsRepository } from '../transactions/repository';
import { assertOperationalWallet, WalletsRepository } from '../wallets/repository';
import { DebtsRepository } from './repository';
import {
  CreateDebtEventBody,
  CreateDebtPartyBody,
  ListDebtEventsQuery,
  ListPartyContractsQuery,
  UpdateDebtPartyBody
} from './schema';

export interface DebtPartyDto {
  id: string;
  name: string;
  contact: string | null;
  note: string | null;
  totalDebtRemaining?: number;
  totalLoanRemaining?: number;
  activeDebtCount?: number;
  activeLoanCount?: number;
  overdueCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface DebtContractDto {
  id: string;
  partyId: string;
  direction: 'debt' | 'loan';
  principalAmount: number;
  remainingBalance: number;
  dueDate: string | null;
  status: 'active' | 'completed';
  isOverdue: boolean;
  note: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface DebtEventDto {
  id: string;
  partyId: string;
  kind: 'borrow' | 'debt_repayment' | 'lend' | 'loan_repayment';
  walletId: string;
  expenseCategoryId: string;
  amount: number;
  occurredDate: string;
  occurredAt: string;
  yearMonth: string;
  note: string | null;
  createdBy: string;
  createdAt: string;
  allocations: Array<{ contractId: string; appliedAmount: number }>;
}

function toPartyDto(row: {
  id: string;
  name: string;
  contact: string | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}): DebtPartyDto {
  return {
    id: row.id,
    name: row.name,
    contact: row.contact,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

export class DebtsService {
  constructor(
    private readonly repo: DebtsRepository = new DebtsRepository(),
    private readonly walletsRepo: WalletsRepository = new WalletsRepository(),
    private readonly budgetingRepo: BudgetingRepository = new BudgetingRepository(),
    private readonly txRepo: TransactionsRepository = new TransactionsRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async listParties(spaceContext: SpaceContext): Promise<DebtPartyDto[]> {
    const db = await this.dbProvider();
    const todayWib = toWibDateString();
    const rows = await this.repo.listPartiesWithStats(db, spaceContext.spaceId, todayWib);

    return rows.map((row) => ({
      ...toPartyDto(row),
      totalDebtRemaining: Number(row.totalDebtRemaining),
      totalLoanRemaining: Number(row.totalLoanRemaining),
      activeDebtCount: Number(row.activeDebtCount),
      activeLoanCount: Number(row.activeLoanCount),
      overdueCount: Number(row.overdueCount)
    }));
  }

  async createParty(spaceContext: SpaceContext, actor: AuthUser, body: CreateDebtPartyBody): Promise<DebtPartyDto> {
    const db = await this.dbProvider();

    try {
      const created = await db.transaction(async (tx) => {
        await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
        const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
          requireActive: true
        });
        if (liveSpace.role === 'member') {
          const hasPerm = await this.repo.hasAnyMemberExpensePermission(tx, spaceContext.spaceId, actor.id);
          if (!hasPerm) {
            throw new AppError(
              ErrorCodes.CATEGORY_PERMISSION_DENIED,
              403,
              'Member must have at least one granted expense category to register a counterparty'
            );
          }
        }
        return this.repo.insertParty(tx, {
          spaceId: spaceContext.spaceId,
          name: body.name,
          contact: body.contact ?? null,
          note: body.note ?? null,
          createdBy: actor.id
        });
      });
      return toPartyDto(created);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.DUPLICATE_RESOURCE, 409, 'Counterparty with this name already exists');
      }
      throw err;
    }
  }

  async updateParty(
    spaceContext: SpaceContext,
    actor: AuthUser,
    partyId: string,
    body: UpdateDebtPartyBody
  ): Promise<DebtPartyDto> {
    const db = await this.dbProvider();
    const now = new Date();
    try {
      const updated = await db.transaction(async (tx) => {
        await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
        await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
          requireOwner: true,
          requireActive: true
        });
        const existing = await this.repo.findPartyByIdInSpace(tx, spaceContext.spaceId, partyId);
        if (!existing) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Debt party not found');
        }
        return this.repo.updateParty(tx, spaceContext.spaceId, existing.id, {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.contact !== undefined ? { contact: body.contact } : {}),
          ...(body.note !== undefined ? { note: body.note } : {}),
          updatedAt: now
        });
      });
      return toPartyDto(updated);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.DUPLICATE_RESOURCE, 409, 'Counterparty with this name already exists');
      }
      throw err;
    }
  }

  async listPartyContracts(
    spaceContext: SpaceContext,
    partyId: string,
    query: ListPartyContractsQuery
  ): Promise<DebtContractDto[]> {
    const db = await this.dbProvider();
    const party = await this.repo.findPartyByIdInSpace(db, spaceContext.spaceId, partyId);
    if (!party) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Debt party not found');
    }

    const todayWib = toWibDateString();
    const rows = await this.repo.listContractsByParty(db, spaceContext.spaceId, partyId, query);
    return rows.map((row) => ({
      id: row.id,
      partyId: row.partyId,
      direction: row.direction as 'debt' | 'loan',
      principalAmount: Number(row.principalAmount),
      remainingBalance: Number(row.remainingBalance),
      dueDate: row.dueDate,
      status: row.status as 'active' | 'completed',
      isOverdue: isOverdueWib(row.status as 'active' | 'completed', row.dueDate, todayWib),
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      completedAt: row.completedAt ? row.completedAt.toISOString() : null
    }));
  }

  async listEvents(
    spaceContext: SpaceContext,
    query: ListDebtEventsQuery
  ): Promise<{ items: DebtEventDto[]; meta: { pagination: PaginationMeta } }> {
    const db = await this.dbProvider();
    const { items, totalItems } = await this.repo.listEventsPaginated(db, spaceContext.spaceId, query);
    const allocs = await this.repo.listAllocationsByEventIds(
      db,
      items.map((i) => i.id)
    );

    const allocMap = new Map<string, Array<{ contractId: string; appliedAmount: number }>>();
    for (const a of allocs) {
      const list = allocMap.get(a.eventId) ?? [];
      list.push({ contractId: a.contractId, appliedAmount: Number(a.appliedAmount) });
      allocMap.set(a.eventId, list);
    }

    return {
      items: items.map((row) => ({
        id: row.id,
        partyId: row.partyId,
        kind: row.kind as DebtEventDto['kind'],
        walletId: row.walletId,
        expenseCategoryId: row.expenseCategoryId,
        amount: Number(row.amount),
        occurredDate: row.occurredDate,
        occurredAt: row.occurredAt.toISOString(),
        yearMonth: row.yearMonth,
        note: row.note,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        allocations: allocMap.get(row.id) ?? []
      })),
      meta: {
        pagination: buildPaginationMeta(query.page, query.limit, totalItems)
      }
    };
  }

  async createEvent(
    spaceContext: SpaceContext,
    actor: AuthUser,
    body: CreateDebtEventBody,
    onBeforeCommit?: (tx: DbExecutor, eventId: string) => Promise<void>
  ): Promise<DebtEventDto> {
    const now = new Date();
    assertDateInOpenWibMonth(body.occurredDate, now);

    const isInflow = body.kind === 'borrow' || body.kind === 'loan_repayment';
    if (isInflow && spaceContext.role !== 'owner') {
      throw new AppError(ErrorCodes.OWNER_ROLE_REQUIRED, 403, `Only space Owner can record ${body.kind} events`);
    }

    const db = await this.dbProvider();
    const yearMonth = body.occurredDate.slice(0, 7);
    let pendingNotification: PersistedSpaceNotification | null = null;

    const eventDto = await db.transaction(async (tx) => {
      // Canonical lock 1: shared_spaces
      await this.budgetingRepo.lockSpaceRow(tx, spaceContext.spaceId);
      const liveSpace = await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireActive: true,
        requireOwner: isInflow
      });
      await this.spaceGuard.assertMonthNotSealed(tx, spaceContext.spaceId, yearMonth);

      const party = await this.repo.findPartyByIdInSpace(tx, spaceContext.spaceId, body.partyId);
      if (!party) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Debt party not found');
      }

      const [category] = await this.budgetingRepo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, [
        body.expenseCategoryId
      ]);
      if (!category) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Expense category not found');
      }
      if (category.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Expense category is archived');
      }
      if (category.type !== 'expense') {
        throw new AppError(
          ErrorCodes.CATEGORY_TYPE_MISMATCH,
          400,
          'Debt/loan events must reference an expense category'
        );
      }

      if (!isInflow && liveSpace.role === 'member') {
        const permitted = await this.txRepo.hasMemberCategoryPermission(
          tx,
          spaceContext.spaceId,
          actor.id,
          category.id
        );
        if (!permitted) {
          throw new AppError(
            ErrorCodes.CATEGORY_PERMISSION_DENIED,
            403,
            'You do not have permission for this expense category'
          );
        }
      }

      if (!isInflow && category.isSystem && !hasValidDanaSisaNote(body.note)) {
        throw new AppError(
          ErrorCodes.DANA_SISA_NOTE_REQUIRED,
          400,
          'Spending from "Dana Sisa" requires a note with at least 3 non-whitespace characters'
        );
      }

      // Canonical lock 2: wallets (id ASC)
      const [wallet] = await this.walletsRepo.lockWalletsInOrder(tx, spaceContext.spaceId, [body.walletId]);
      assertOperationalWallet(wallet, 'RDN wallets cannot be used for debt/loan events');

      if (!isInflow && wallet.balance < body.amount) {
        throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient wallet balance', {
          walletId: wallet.id,
          available: wallet.balance,
          required: body.amount
        });
      }

      // Canonical lock 3: monthly_category_budgets (category_id ASC)
      const [budget] = await this.budgetingRepo.ensureAndLockMonthlyBudgets(tx, spaceContext.spaceId, yearMonth, [
        category.id
      ]);

      if (!isInflow && budget.remaining_balance < body.amount) {
        throw new AppError(ErrorCodes.INSUFFICIENT_CATEGORY_BUDGET, 422, 'Insufficient monthly category budget');
      }

      // Canonical lock 4: debt_loan_contracts (created_at ASC, id ASC) for FIFO settlements
      const allocations: Array<{ contractId: string; appliedAmount: number }> = [];

      if (body.kind === 'debt_repayment' || body.kind === 'loan_repayment') {
        const direction = body.kind === 'debt_repayment' ? 'debt' : 'loan';
        const contracts = await this.repo.lockActiveContractsFifo(tx, spaceContext.spaceId, party.id, direction);
        const fifo = computeFifoAllocations(
          body.amount,
          contracts.map((c) => ({
            id: c.id,
            remainingBalance: c.remaining_balance,
            createdAt: c.created_at
          }))
        );
        for (const item of fifo) {
          await this.repo.updateContractSettlement(
            tx,
            spaceContext.spaceId,
            item.contractId,
            item.newRemainingBalance,
            item.completed,
            now
          );
          allocations.push({ contractId: item.contractId, appliedAmount: item.appliedAmount });
        }
      } else {
        const direction = body.kind === 'borrow' ? 'debt' : 'loan';
        const contract = await this.repo.insertContract(tx, {
          spaceId: spaceContext.spaceId,
          partyId: party.id,
          direction,
          principalAmount: body.amount,
          remainingBalance: body.amount,
          dueDate: body.dueDate ?? null,
          status: 'active',
          note: body.note ?? null,
          completedAt: null,
          createdBy: actor.id
        });
        allocations.push({ contractId: contract.id, appliedAmount: body.amount });
      }

      // Apply wallet & category budget updates
      if (isInflow) {
        await this.walletsRepo.updateWalletBalance(
          tx,
          wallet.id,
          assertSafeIdrSum(wallet.balance, body.amount, 'walletBalance'),
          now
        );
        await this.budgetingRepo.updateMonthlyBudgetRow(
          tx,
          spaceContext.spaceId,
          budget.id,
          {
            allocatedAmount: assertSafeIdrSum(budget.allocated_amount, body.amount, 'allocatedAmount'),
            spentAmount: budget.spent_amount,
            remainingBalance: assertSafeIdrSum(budget.remaining_balance, body.amount, 'remainingBalance'),
            warningNotified: budget.warning_notified
          },
          now
        );
      } else {
        const newSpent = assertSafeIdrSum(budget.spent_amount, body.amount, 'spentAmount');
        const newRemaining = budget.remaining_balance - body.amount;
        const warn =
          !category.isSystem && shouldTriggerBudgetWarning(budget.allocated_amount, newSpent, budget.warning_notified);

        await this.walletsRepo.updateWalletBalance(tx, wallet.id, wallet.balance - body.amount, now);
        await this.budgetingRepo.updateMonthlyBudgetRow(
          tx,
          spaceContext.spaceId,
          budget.id,
          {
            allocatedAmount: budget.allocated_amount,
            spentAmount: newSpent,
            remainingBalance: newRemaining,
            warningNotified: budget.warning_notified || warn
          },
          now
        );

        if (warn) {
          pendingNotification = await insertBudgetWarningNotificationInTx(tx, {
            spaceId: spaceContext.spaceId,
            categoryId: category.id,
            categoryName: category.name,
            yearMonth,
            spentAmount: newSpent,
            allocatedAmount: budget.allocated_amount
          });
        }
      }

      const event = await this.repo.insertEvent(tx, {
        spaceId: spaceContext.spaceId,
        partyId: party.id,
        kind: body.kind,
        walletId: wallet.id,
        expenseCategoryId: category.id,
        amount: body.amount,
        occurredDate: body.occurredDate,
        occurredAt: now,
        yearMonth,
        note: body.note ?? null,
        createdBy: actor.id
      });

      await this.repo.insertEventAllocations(
        tx,
        allocations.map((a) => ({
          spaceId: spaceContext.spaceId,
          eventId: event.id,
          contractId: a.contractId,
          appliedAmount: a.appliedAmount
        }))
      );

      if (onBeforeCommit) {
        await onBeforeCommit(tx, event.id);
      }

      return {
        id: event.id,
        partyId: event.partyId,
        kind: event.kind as DebtEventDto['kind'],
        walletId: event.walletId,
        expenseCategoryId: event.expenseCategoryId,
        amount: Number(event.amount),
        occurredDate: event.occurredDate,
        occurredAt: event.occurredAt.toISOString(),
        yearMonth: event.yearMonth,
        note: event.note,
        createdBy: event.createdBy,
        createdAt: event.createdAt.toISOString(),
        allocations
      };
    });

    await dispatchFcmBestEffort(db, pendingNotification);
    return eventDto;
  }
}
