import { and, asc, count, desc, eq, gte, lte, sql } from 'drizzle-orm';
import {
  categories,
  DbExecutor,
  memberCategoryPermissions,
  spaceMemberships,
  transactionBudgetAllocations,
  transactions
} from '../../db';
import { ListTransactionsQuery } from './schema';

export class TransactionsRepository {
  async listPaginated(db: DbExecutor, spaceId: string, query: ListTransactionsQuery) {
    const conditions = [eq(transactions.spaceId, spaceId), eq(transactions.isDeleted, false)];

    if (query.yearMonth) conditions.push(eq(transactions.yearMonth, query.yearMonth));
    if (query.fromDate) conditions.push(gte(transactions.occurredDate, query.fromDate));
    if (query.toDate) conditions.push(lte(transactions.occurredDate, query.toDate));
    if (query.type) conditions.push(eq(transactions.type, query.type));
    if (query.walletId) conditions.push(eq(transactions.walletId, query.walletId));
    if (query.categoryId) conditions.push(eq(transactions.categoryId, query.categoryId));
    if (query.source) conditions.push(eq(transactions.source, query.source));
    if (query.createdBy) conditions.push(eq(transactions.createdBy, query.createdBy));

    const whereClause = and(...conditions);

    const sortColumn =
      query.sortBy === 'amount'
        ? transactions.amount
        : query.sortBy === 'createdAt'
          ? transactions.createdAt
          : transactions.occurredDate;

    const primaryOrder = query.sortOrder === 'asc' ? asc(sortColumn) : desc(sortColumn);
    const offset = (query.page - 1) * query.limit;

    const [rows, totalRows] = await Promise.all([
      db
        .select()
        .from(transactions)
        .where(whereClause)
        .orderBy(primaryOrder, desc(transactions.createdAt), desc(transactions.id))
        .limit(query.limit)
        .offset(offset),
      db.select({ total: count() }).from(transactions).where(whereClause)
    ]);

    return {
      items: rows,
      totalItems: Number(totalRows[0]?.total ?? 0)
    };
  }

  async findByIdInSpace(db: DbExecutor, spaceId: string, transactionId: string) {
    const [row] = await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.id, transactionId), eq(transactions.spaceId, spaceId), eq(transactions.isDeleted, false))
      )
      .limit(1);
    return row ?? null;
  }

  async findByOcrKey(db: DbExecutor, spaceId: string, ocrSubmissionKey: string) {
    const [row] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.spaceId, spaceId), eq(transactions.ocrSubmissionKey, ocrSubmissionKey)))
      .limit(1);
    return row ?? null;
  }

  async listAllocationsByTransactionId(db: DbExecutor, transactionId: string) {
    return db
      .select({
        id: transactionBudgetAllocations.id,
        categoryId: transactionBudgetAllocations.categoryId,
        categoryName: categories.name,
        allocationKind: transactionBudgetAllocations.allocationKind,
        amount: transactionBudgetAllocations.amount
      })
      .from(transactionBudgetAllocations)
      .innerJoin(categories, eq(transactionBudgetAllocations.categoryId, categories.id))
      .where(eq(transactionBudgetAllocations.transactionId, transactionId))
      .orderBy(asc(transactionBudgetAllocations.createdAt), asc(transactionBudgetAllocations.id));
  }

  async hasMemberCategoryPermission(
    db: DbExecutor,
    spaceId: string,
    userId: string,
    categoryId: string
  ): Promise<boolean> {
    const [row] = await db
      .select({ id: memberCategoryPermissions.id })
      .from(memberCategoryPermissions)
      .innerJoin(spaceMemberships, eq(memberCategoryPermissions.membershipId, spaceMemberships.id))
      .where(
        and(
          eq(memberCategoryPermissions.spaceId, spaceId),
          eq(spaceMemberships.spaceId, spaceId),
          eq(spaceMemberships.userId, userId),
          eq(spaceMemberships.status, 'active'),
          eq(memberCategoryPermissions.categoryId, categoryId)
        )
      )
      .limit(1);
    return Boolean(row);
  }

  async insertTransaction(tx: DbExecutor, input: typeof transactions.$inferInsert) {
    const [created] = await tx.insert(transactions).values(input).returning();
    return created;
  }

  async insertAllocations(
    tx: DbExecutor,
    rows: Array<typeof transactionBudgetAllocations.$inferInsert>
  ): Promise<void> {
    if (rows.length === 0) return;
    await tx.insert(transactionBudgetAllocations).values(rows);
  }

  async deleteAllocationsByTransactionId(tx: DbExecutor, spaceId: string, transactionId: string): Promise<void> {
    await tx
      .delete(transactionBudgetAllocations)
      .where(
        and(
          eq(transactionBudgetAllocations.spaceId, spaceId),
          eq(transactionBudgetAllocations.transactionId, transactionId)
        )
      );
  }

  async updateTransaction(
    tx: DbExecutor,
    spaceId: string,
    transactionId: string,
    values: {
      walletId: string;
      categoryId: string;
      amount: number;
      occurredDate: string;
      occurredAt: Date;
      yearMonth: string;
      note: string | null;
      updatedBy: string;
      updatedAt: Date;
    }
  ) {
    const [updated] = await tx
      .update(transactions)
      .set(values)
      .where(and(eq(transactions.id, transactionId), eq(transactions.spaceId, spaceId)))
      .returning();
    return updated;
  }

  async softDeleteTransaction(
    tx: DbExecutor,
    spaceId: string,
    transactionId: string,
    deletedBy: string,
    now: Date
  ): Promise<void> {
    await tx
      .update(transactions)
      .set({
        isDeleted: true,
        deletedAt: now,
        deletedBy,
        updatedAt: now
      })
      .where(sql`${transactions.id} = ${transactionId} AND ${transactions.spaceId} = ${spaceId}`);
  }
}
