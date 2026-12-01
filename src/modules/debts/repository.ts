import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import {
  DbExecutor,
  debtLoanContracts,
  debtLoanEventAllocations,
  debtLoanEvents,
  debtLoanParties,
  memberCategoryPermissions,
  spaceMemberships
} from '../../db';
import { ListDebtEventsQuery, ListPartyContractsQuery } from './schema';

export type LockedContractRow = {
  id: string;
  remaining_balance: number;
  created_at: Date;
};

export class DebtsRepository {
  async listPartiesWithActiveContracts(db: DbExecutor, spaceId: string) {
    const [parties, activeContracts] = await Promise.all([
      db
        .select()
        .from(debtLoanParties)
        .where(eq(debtLoanParties.spaceId, spaceId))
        .orderBy(asc(debtLoanParties.name), asc(debtLoanParties.id)),
      db
        .select()
        .from(debtLoanContracts)
        .where(and(eq(debtLoanContracts.spaceId, spaceId), eq(debtLoanContracts.status, 'active')))
    ]);

    return { parties, activeContracts };
  }

  async hasAnyMemberExpensePermission(db: DbExecutor, spaceId: string, userId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: memberCategoryPermissions.id })
      .from(memberCategoryPermissions)
      .innerJoin(spaceMemberships, eq(memberCategoryPermissions.membershipId, spaceMemberships.id))
      .where(
        and(
          eq(memberCategoryPermissions.spaceId, spaceId),
          eq(spaceMemberships.spaceId, spaceId),
          eq(spaceMemberships.userId, userId),
          eq(spaceMemberships.status, 'active')
        )
      )
      .limit(1);
    return Boolean(row);
  }

  async findPartyByIdInSpace(db: DbExecutor, spaceId: string, partyId: string) {
    const [row] = await db
      .select()
      .from(debtLoanParties)
      .where(and(eq(debtLoanParties.id, partyId), eq(debtLoanParties.spaceId, spaceId)))
      .limit(1);
    return row ?? null;
  }

  async insertParty(tx: DbExecutor, values: typeof debtLoanParties.$inferInsert) {
    const [created] = await tx.insert(debtLoanParties).values(values).returning();
    return created;
  }

  async updateParty(tx: DbExecutor, partyId: string, values: Partial<typeof debtLoanParties.$inferInsert>) {
    const [updated] = await tx.update(debtLoanParties).set(values).where(eq(debtLoanParties.id, partyId)).returning();
    return updated;
  }

  async listContractsByParty(db: DbExecutor, spaceId: string, partyId: string, query: ListPartyContractsQuery) {
    const conditions = [eq(debtLoanContracts.spaceId, spaceId), eq(debtLoanContracts.partyId, partyId)];
    if (query.direction) conditions.push(eq(debtLoanContracts.direction, query.direction));
    if (query.status) conditions.push(eq(debtLoanContracts.status, query.status));

    return db
      .select()
      .from(debtLoanContracts)
      .where(and(...conditions))
      .orderBy(asc(debtLoanContracts.createdAt), asc(debtLoanContracts.id));
  }

  async lockActiveContractsFifo(
    tx: DbExecutor,
    spaceId: string,
    partyId: string,
    direction: 'debt' | 'loan'
  ): Promise<LockedContractRow[]> {
    const rows = await tx.execute<LockedContractRow>(
      sql`SELECT id, remaining_balance, created_at
          FROM debt_loan_contracts
          WHERE space_id = ${spaceId}
            AND party_id = ${partyId}
            AND direction = ${direction}
            AND status = 'active'
          ORDER BY created_at ASC, id ASC
          FOR UPDATE`
    );

    return rows.map((row) => ({
      id: row.id,
      remaining_balance: Number(row.remaining_balance),
      created_at: new Date(row.created_at)
    }));
  }

  async insertContract(tx: DbExecutor, values: typeof debtLoanContracts.$inferInsert) {
    const [created] = await tx.insert(debtLoanContracts).values(values).returning();
    return created;
  }

  async updateContractSettlement(
    tx: DbExecutor,
    contractId: string,
    remainingBalance: number,
    completed: boolean,
    now: Date
  ): Promise<void> {
    await tx
      .update(debtLoanContracts)
      .set({
        remainingBalance,
        status: completed ? 'completed' : 'active',
        completedAt: completed ? now : null,
        updatedAt: now
      })
      .where(eq(debtLoanContracts.id, contractId));
  }

  async insertEvent(tx: DbExecutor, values: typeof debtLoanEvents.$inferInsert) {
    const [created] = await tx.insert(debtLoanEvents).values(values).returning();
    return created;
  }

  async insertEventAllocations(tx: DbExecutor, rows: Array<typeof debtLoanEventAllocations.$inferInsert>) {
    if (rows.length === 0) return;
    await tx.insert(debtLoanEventAllocations).values(rows);
  }

  async listEventsPaginated(db: DbExecutor, spaceId: string, query: ListDebtEventsQuery) {
    const conditions = [eq(debtLoanEvents.spaceId, spaceId)];
    if (query.partyId) conditions.push(eq(debtLoanEvents.partyId, query.partyId));
    if (query.kind) conditions.push(eq(debtLoanEvents.kind, query.kind));
    if (query.yearMonth) conditions.push(eq(debtLoanEvents.yearMonth, query.yearMonth));

    const whereClause = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [rows, totalRows] = await Promise.all([
      db
        .select()
        .from(debtLoanEvents)
        .where(whereClause)
        .orderBy(desc(debtLoanEvents.occurredDate), desc(debtLoanEvents.createdAt), desc(debtLoanEvents.id))
        .limit(query.limit)
        .offset(offset),
      db.select({ total: count() }).from(debtLoanEvents).where(whereClause)
    ]);

    return {
      items: rows,
      totalItems: Number(totalRows[0]?.total ?? 0)
    };
  }

  async listAllocationsByEventIds(db: DbExecutor, eventIds: string[]) {
    if (eventIds.length === 0) return [];
    return db
      .select()
      .from(debtLoanEventAllocations)
      .where(inArray(debtLoanEventAllocations.eventId, eventIds))
      .orderBy(asc(debtLoanEventAllocations.createdAt), asc(debtLoanEventAllocations.id));
  }
}
