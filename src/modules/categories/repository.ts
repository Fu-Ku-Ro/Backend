import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import {
  budgetingRuleLines,
  budgetingRules,
  categories,
  DbExecutor,
  memberCategoryPermissions,
  monthlyCategoryBudgets,
  recurringSchedules
} from '../../db';

export class CategoriesRepository {
  async lockSpaceRow(tx: DbExecutor, spaceId: string): Promise<void> {
    await tx.execute(sql`SELECT id FROM shared_spaces WHERE id = ${spaceId} FOR UPDATE`);
  }
  async listBySpace(
    db: DbExecutor,
    spaceId: string,
    filters: { type?: 'income' | 'expense'; includeArchived: boolean }
  ) {
    const conditions = [eq(categories.spaceId, spaceId)];
    if (filters.type) {
      conditions.push(eq(categories.type, filters.type));
    }
    if (!filters.includeArchived) {
      conditions.push(eq(categories.status, 'active'));
    }

    return db
      .select()
      .from(categories)
      .where(and(...conditions))
      .orderBy(asc(categories.isSystem), asc(categories.name));
  }

  async findByIdInSpace(db: DbExecutor, spaceId: string, categoryId: string) {
    const [row] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.id, categoryId), eq(categories.spaceId, spaceId)))
      .limit(1);
    return row ?? null;
  }

  async create(
    db: DbExecutor,
    input: {
      spaceId: string;
      parentCategoryId: string | null;
      name: string;
      type: 'income' | 'expense';
      icon: string;
      color: string;
    }
  ) {
    const [created] = await db.insert(categories).values(input).returning();
    return created;
  }

  async update(
    db: DbExecutor,
    spaceId: string,
    categoryId: string,
    patch: Partial<{ name: string; icon: string; color: string }>
  ) {
    const [updated] = await db
      .update(categories)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(categories.id, categoryId), eq(categories.spaceId, spaceId)))
      .returning();
    return updated;
  }

  async hasActiveChildren(db: DbExecutor, spaceId: string, categoryId: string): Promise<boolean> {
    const rows = await db
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.spaceId, spaceId),
          eq(categories.parentCategoryId, categoryId),
          eq(categories.status, 'active')
        )
      )
      .limit(1);
    return rows.length > 0;
  }

  async hasPositiveMonthBudget(
    db: DbExecutor,
    spaceId: string,
    categoryId: string,
    yearMonth: string
  ): Promise<boolean> {
    const rows = await db
      .select({ id: monthlyCategoryBudgets.id })
      .from(monthlyCategoryBudgets)
      .where(
        and(
          eq(monthlyCategoryBudgets.spaceId, spaceId),
          eq(monthlyCategoryBudgets.categoryId, categoryId),
          eq(monthlyCategoryBudgets.yearMonth, yearMonth),
          gt(monthlyCategoryBudgets.remainingBalance, 0)
        )
      )
      .limit(1);
    return rows.length > 0;
  }

  async isReferencedByActiveOrScheduledRule(db: DbExecutor, spaceId: string, categoryId: string): Promise<boolean> {
    const incomeRef = await db
      .select({ id: budgetingRules.id })
      .from(budgetingRules)
      .where(
        and(
          eq(budgetingRules.spaceId, spaceId),
          eq(budgetingRules.incomeCategoryId, categoryId),
          inArray(budgetingRules.status, ['active', 'scheduled'])
        )
      )
      .limit(1);
    if (incomeRef.length > 0) return true;

    const expenseRef = await db
      .select({ id: budgetingRuleLines.id })
      .from(budgetingRuleLines)
      .innerJoin(budgetingRules, eq(budgetingRules.id, budgetingRuleLines.ruleId))
      .where(
        and(
          eq(budgetingRules.spaceId, spaceId),
          eq(budgetingRuleLines.expenseCategoryId, categoryId),
          inArray(budgetingRules.status, ['active', 'scheduled'])
        )
      )
      .limit(1);
    return expenseRef.length > 0;
  }

  async isReferencedByActiveRecurring(db: DbExecutor, spaceId: string, categoryId: string): Promise<boolean> {
    const rows = await db
      .select({ id: recurringSchedules.id })
      .from(recurringSchedules)
      .where(
        and(
          eq(recurringSchedules.spaceId, spaceId),
          eq(recurringSchedules.categoryId, categoryId),
          eq(recurringSchedules.status, 'active')
        )
      )
      .limit(1);
    return rows.length > 0;
  }

  async archive(db: DbExecutor, spaceId: string, categoryId: string): Promise<void> {
    await db
      .update(categories)
      .set({ status: 'archived', archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(categories.id, categoryId), eq(categories.spaceId, spaceId)));
  }

  async deletePermissionsForCategory(tx: DbExecutor, spaceId: string, categoryId: string): Promise<void> {
    await tx
      .delete(memberCategoryPermissions)
      .where(and(eq(memberCategoryPermissions.spaceId, spaceId), eq(memberCategoryPermissions.categoryId, categoryId)));
  }
}
