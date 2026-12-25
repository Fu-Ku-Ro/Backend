import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { budgetingRuleLines, budgetingRules, categories, DbExecutor, monthlyCategoryBudgets } from '../../db';

export type LockedMonthlyBudgetRow = {
  id: string;
  space_id: string;
  category_id: string;
  year_month: string;
  opening_balance: number;
  allocated_amount: number;
  rollover_in_amount: number;
  spent_amount: number;
  remaining_balance: number;
  warning_notified: boolean;
};

export interface BudgetRowUpdate {
  allocatedAmount: number;
  spentAmount: number;
  remainingBalance: number;
  warningNotified: boolean;
}

export class BudgetingRepository {
  async lockSpaceRow(tx: DbExecutor, spaceId: string): Promise<void> {
    await tx.execute(sql`SELECT id FROM shared_spaces WHERE id = ${spaceId} FOR UPDATE`);
  }

  async findDanaSisaCategory(db: DbExecutor, spaceId: string) {
    const [row] = await db
      .select()
      .from(categories)
      .where(and(eq(categories.spaceId, spaceId), eq(categories.isSystem, true)))
      .limit(1);
    return row ?? null;
  }

  async findCategoriesByIdsInSpace(db: DbExecutor, spaceId: string, categoryIds: string[]) {
    const unique = [...new Set(categoryIds)];
    if (unique.length === 0) return [];
    return db
      .select()
      .from(categories)
      .where(and(eq(categories.spaceId, spaceId), inArray(categories.id, unique)));
  }

  async listSpaceCategories(db: DbExecutor, spaceId: string) {
    return db
      .select()
      .from(categories)
      .where(eq(categories.spaceId, spaceId))
      .orderBy(desc(categories.isSystem), asc(categories.name));
  }

  async listMonthlyBudgets(db: DbExecutor, spaceId: string, yearMonth: string) {
    return db
      .select()
      .from(monthlyCategoryBudgets)
      .where(and(eq(monthlyCategoryBudgets.spaceId, spaceId), eq(monthlyCategoryBudgets.yearMonth, yearMonth)))
      .orderBy(asc(monthlyCategoryBudgets.categoryId));
  }

  async findLatestPriorDanaSisaClosingBalance(
    db: DbExecutor,
    spaceId: string,
    danaSisaCategoryId: string,
    yearMonth: string
  ): Promise<number> {
    const [row] = await db
      .select({ remainingBalance: monthlyCategoryBudgets.remainingBalance })
      .from(monthlyCategoryBudgets)
      .where(
        and(
          eq(monthlyCategoryBudgets.spaceId, spaceId),
          eq(monthlyCategoryBudgets.categoryId, danaSisaCategoryId),
          lt(monthlyCategoryBudgets.yearMonth, yearMonth)
        )
      )
      .orderBy(desc(monthlyCategoryBudgets.yearMonth))
      .limit(1);

    return row ? Number(row.remainingBalance) : 0;
  }

  /**
   * Ensures monthly_category_budgets rows exist (carrying forward prior "Dana Sisa" balance if needed)
   * and locks them in canonical category_id ASC order via SELECT ... FOR UPDATE.
   */
  async ensureAndLockMonthlyBudgets(
    tx: DbExecutor,
    spaceId: string,
    yearMonth: string,
    categoryIds: string[]
  ): Promise<LockedMonthlyBudgetRow[]> {
    const uniqueSorted = [...new Set(categoryIds)].sort();
    if (uniqueSorted.length === 0) {
      return [];
    }

    const existingRows = await tx
      .select({ categoryId: monthlyCategoryBudgets.categoryId })
      .from(monthlyCategoryBudgets)
      .where(
        and(
          eq(monthlyCategoryBudgets.spaceId, spaceId),
          eq(monthlyCategoryBudgets.yearMonth, yearMonth),
          inArray(monthlyCategoryBudgets.categoryId, uniqueSorted)
        )
      );
    const existingSet = new Set(existingRows.map((r) => r.categoryId));
    const missingIds = uniqueSorted.filter((id) => !existingSet.has(id));

    if (missingIds.length > 0) {
      const danaSisa = await this.findDanaSisaCategory(tx, spaceId);
      const valuesToInsert: Array<typeof monthlyCategoryBudgets.$inferInsert> = [];

      for (const categoryId of missingIds) {
        let openingBalance = 0;
        if (danaSisa && categoryId === danaSisa.id) {
          openingBalance = await this.findLatestPriorDanaSisaClosingBalance(tx, spaceId, danaSisa.id, yearMonth);
        }
        valuesToInsert.push({
          spaceId,
          categoryId,
          yearMonth,
          openingBalance,
          allocatedAmount: 0,
          rolloverInAmount: 0,
          spentAmount: 0,
          remainingBalance: openingBalance,
          warningNotified: false
        });
      }

      await tx.insert(monthlyCategoryBudgets).values(valuesToInsert).onConflictDoNothing();
    }

    const idLiterals = sql.join(
      uniqueSorted.map((id) => sql`${id}::uuid`),
      sql`, `
    );

    const locked = await tx.execute<LockedMonthlyBudgetRow>(
      sql`SELECT id, space_id, category_id, year_month, opening_balance, allocated_amount, rollover_in_amount, spent_amount, remaining_balance, warning_notified
          FROM monthly_category_budgets
          WHERE space_id = ${spaceId} AND year_month = ${yearMonth} AND category_id IN (${idLiterals})
          ORDER BY category_id ASC
          FOR UPDATE`
    );

    return locked.map((row) => ({
      ...row,
      opening_balance: Number(row.opening_balance),
      allocated_amount: Number(row.allocated_amount),
      rollover_in_amount: Number(row.rollover_in_amount),
      spent_amount: Number(row.spent_amount),
      remaining_balance: Number(row.remaining_balance)
    }));
  }

  async updateMonthlyBudgetRow(
    tx: DbExecutor,
    spaceId: string,
    budgetId: string,
    update: BudgetRowUpdate,
    now: Date
  ): Promise<void> {
    await tx
      .update(monthlyCategoryBudgets)
      .set({
        allocatedAmount: update.allocatedAmount,
        spentAmount: update.spentAmount,
        remainingBalance: update.remainingBalance,
        warningNotified: update.warningNotified,
        updatedAt: now
      })
      .where(and(eq(monthlyCategoryBudgets.id, budgetId), eq(monthlyCategoryBudgets.spaceId, spaceId)));
  }

  async listRules(db: DbExecutor, spaceId: string, status?: 'active' | 'scheduled' | 'historical' | 'canceled') {
    const conditions = [eq(budgetingRules.spaceId, spaceId)];
    if (status) {
      conditions.push(eq(budgetingRules.status, status));
    }
    return db
      .select()
      .from(budgetingRules)
      .where(and(...conditions))
      .orderBy(desc(budgetingRules.createdAt), desc(budgetingRules.id));
  }

  async findActiveRule(db: DbExecutor, spaceId: string) {
    const [row] = await db
      .select()
      .from(budgetingRules)
      .where(and(eq(budgetingRules.spaceId, spaceId), eq(budgetingRules.status, 'active')))
      .limit(1);
    return row ?? null;
  }

  async findScheduledRule(db: DbExecutor, spaceId: string) {
    const [row] = await db
      .select()
      .from(budgetingRules)
      .where(and(eq(budgetingRules.spaceId, spaceId), eq(budgetingRules.status, 'scheduled')))
      .limit(1);
    return row ?? null;
  }

  async listRuleLinesByRuleIds(db: DbExecutor, ruleIds: string[]) {
    if (ruleIds.length === 0) return [];
    return db
      .select({
        id: budgetingRuleLines.id,
        ruleId: budgetingRuleLines.ruleId,
        expenseCategoryId: budgetingRuleLines.expenseCategoryId,
        percentage: budgetingRuleLines.percentage,
        categoryName: categories.name,
        categoryStatus: categories.status
      })
      .from(budgetingRuleLines)
      .innerJoin(categories, eq(budgetingRuleLines.expenseCategoryId, categories.id))
      .where(inArray(budgetingRuleLines.ruleId, ruleIds))
      .orderBy(asc(categories.name), asc(budgetingRuleLines.id));
  }

  async cancelRule(tx: DbExecutor, spaceId: string, ruleId: string, now: Date) {
    await tx
      .update(budgetingRules)
      .set({
        status: 'canceled',
        updatedAt: now
      })
      .where(and(eq(budgetingRules.id, ruleId), eq(budgetingRules.spaceId, spaceId)));
  }

  async createRuleWithLines(
    tx: DbExecutor,
    input: {
      spaceId: string;
      incomeCategoryId: string;
      status: 'active' | 'scheduled';
      effectiveMonth: string;
      activatedAt: Date | null;
      createdBy: string;
      lines: Array<{ expenseCategoryId: string; percentage: number }>;
    }
  ) {
    const [rule] = await tx
      .insert(budgetingRules)
      .values({
        spaceId: input.spaceId,
        incomeCategoryId: input.incomeCategoryId,
        status: input.status,
        effectiveMonth: input.effectiveMonth,
        activatedAt: input.activatedAt,
        retiredAt: null,
        createdBy: input.createdBy
      })
      .returning();

    await tx.insert(budgetingRuleLines).values(
      input.lines.map((line) => ({
        ruleId: rule.id,
        expenseCategoryId: line.expenseCategoryId,
        percentage: line.percentage
      }))
    );

    return rule;
  }
}
