import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { calculateDanaSisaUsagePct } from '../../shared/money/idr';
import { getNextYearMonth, toWibYearMonth } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { BudgetingRepository } from './repository';
import { CreateBudgetingRuleBody, GetBudgetsQuery, ListBudgetingRulesQuery } from './schema';

export interface MonthlyBudgetsDto {
  yearMonth: string;
  isClosedMonth: boolean;
  danaSisa: {
    categoryId: string;
    openingBalance: number;
    allocatedInMonth: number;
    rolloverInAmount: number;
    spentInMonth: number;
    remainingBalance: number;
    usagePct: number;
  };
  categories: Array<{
    categoryId: string;
    categoryName: string;
    allocatedAmount: number;
    spentAmount: number;
    remainingBalance: number;
    warningNotified: boolean;
  }>;
}

export interface BudgetingRuleDto {
  id: string;
  incomeCategoryId: string;
  status: 'active' | 'scheduled' | 'historical' | 'canceled';
  effectiveMonth: string;
  activatedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
  lines: Array<{
    expenseCategoryId: string;
    categoryName: string;
    percentage: number;
  }>;
}

function toRuleDto(
  rule: {
    id: string;
    incomeCategoryId: string;
    status: string;
    effectiveMonth: string;
    activatedAt: Date | null;
    retiredAt: Date | null;
    createdAt: Date;
  },
  lines: Array<{ expenseCategoryId: string; categoryName: string; percentage: number }>
): BudgetingRuleDto {
  return {
    id: rule.id,
    incomeCategoryId: rule.incomeCategoryId,
    status: rule.status as BudgetingRuleDto['status'],
    effectiveMonth: rule.effectiveMonth,
    activatedAt: rule.activatedAt ? rule.activatedAt.toISOString() : null,
    retiredAt: rule.retiredAt ? rule.retiredAt.toISOString() : null,
    createdAt: rule.createdAt.toISOString(),
    lines
  };
}

export class BudgetingService {
  constructor(
    private readonly repo: BudgetingRepository = new BudgetingRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async getBudgets(spaceContext: SpaceContext, query: GetBudgetsQuery): Promise<MonthlyBudgetsDto> {
    const db = await this.dbProvider();
    const currentWibMonth = toWibYearMonth();
    const targetMonth = query.yearMonth ?? currentWibMonth;

    const [allCategories, budgetRows, isCurrentMonthSealed] = await Promise.all([
      this.repo.listSpaceCategories(db, spaceContext.spaceId),
      this.repo.listMonthlyBudgets(db, spaceContext.spaceId, targetMonth),
      targetMonth === currentWibMonth
        ? this.spaceGuard.isMonthSealed(db, spaceContext.spaceId, targetMonth)
        : Promise.resolve(false)
    ]);

    const categoryById = new Map(allCategories.map((c) => [c.id, c]));
    const budgetByCategoryId = new Map(budgetRows.map((b) => [b.categoryId, b]));

    const danaSisaCat = allCategories.find((c) => c.isSystem);
    if (!danaSisaCat) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'System "Dana Sisa" category not found');
    }

    const existingDanaSisaRow = budgetByCategoryId.get(danaSisaCat.id);
    const danaSisaOpening = existingDanaSisaRow
      ? Number(existingDanaSisaRow.openingBalance)
      : await this.repo.findLatestPriorDanaSisaClosingBalance(db, spaceContext.spaceId, danaSisaCat.id, targetMonth);
    const danaSisaAllocated = existingDanaSisaRow ? Number(existingDanaSisaRow.allocatedAmount) : 0;
    const danaSisaRollover = existingDanaSisaRow ? Number(existingDanaSisaRow.rolloverInAmount) : 0;
    const danaSisaSpent = existingDanaSisaRow ? Number(existingDanaSisaRow.spentAmount) : 0;
    const danaSisaRemaining = existingDanaSisaRow ? Number(existingDanaSisaRow.remainingBalance) : danaSisaOpening;

    const danaSisaDto = {
      categoryId: danaSisaCat.id,
      openingBalance: danaSisaOpening,
      allocatedInMonth: danaSisaAllocated,
      rolloverInAmount: danaSisaRollover,
      spentInMonth: danaSisaSpent,
      remainingBalance: danaSisaRemaining,
      usagePct: calculateDanaSisaUsagePct(danaSisaOpening, danaSisaAllocated, danaSisaSpent)
    };

    const regularCategoryIds = new Set<string>();
    for (const cat of allCategories) {
      if (!cat.isSystem && cat.type === 'expense' && cat.status === 'active') {
        regularCategoryIds.add(cat.id);
      }
    }
    for (const row of budgetRows) {
      if (row.categoryId !== danaSisaCat.id) {
        regularCategoryIds.add(row.categoryId);
      }
    }

    const categoriesDto = [...regularCategoryIds]
      .map((categoryId) => {
        const cat = categoryById.get(categoryId);
        const row = budgetByCategoryId.get(categoryId);
        return {
          categoryId,
          categoryName: cat?.name ?? 'Unknown Category',
          allocatedAmount: row ? Number(row.allocatedAmount) : 0,
          spentAmount: row ? Number(row.spentAmount) : 0,
          remainingBalance: row ? Number(row.remainingBalance) : 0,
          warningNotified: row ? Boolean(row.warningNotified) : false
        };
      })
      .sort((a, b) => a.categoryName.localeCompare(b.categoryName));

    return {
      yearMonth: targetMonth,
      isClosedMonth: targetMonth < currentWibMonth || isCurrentMonthSealed,
      danaSisa: danaSisaDto,
      categories: categoriesDto
    };
  }

  async listRules(spaceContext: SpaceContext, query: ListBudgetingRulesQuery): Promise<BudgetingRuleDto[]> {
    const db = await this.dbProvider();
    const rules = await this.repo.listRules(db, spaceContext.spaceId, query.status);
    if (rules.length === 0) {
      return [];
    }

    const allLines = await this.repo.listRuleLinesByRuleIds(
      db,
      rules.map((r) => r.id)
    );
    const linesByRuleId = new Map<
      string,
      Array<{ expenseCategoryId: string; categoryName: string; percentage: number }>
    >();
    for (const line of allLines) {
      const group = linesByRuleId.get(line.ruleId) ?? [];
      group.push({
        expenseCategoryId: line.expenseCategoryId,
        categoryName: line.categoryName,
        percentage: Number(line.percentage)
      });
      linesByRuleId.set(line.ruleId, group);
    }

    return rules.map((rule) => toRuleDto(rule, linesByRuleId.get(rule.id) ?? []));
  }

  async createOrScheduleRule(
    spaceContext: SpaceContext,
    actor: AuthUser,
    body: CreateBudgetingRuleBody
  ): Promise<BudgetingRuleDto> {
    const totalPct = body.lines.reduce((acc, line) => acc + line.percentage, 0);
    if (totalPct !== 100) {
      throw new AppError(
        ErrorCodes.BUDGET_RULE_SUM_INVALID,
        400,
        'Budgeting rule percentages must sum strictly to 100'
      );
    }

    const seenExpenseIds = new Set<string>();
    for (const line of body.lines) {
      if (seenExpenseIds.has(line.expenseCategoryId)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Duplicate expenseCategoryId in budgeting rule lines');
      }
      seenExpenseIds.add(line.expenseCategoryId);
    }

    const db = await this.dbProvider();
    const now = new Date();
    const currentWibMonth = toWibYearMonth(now);

    return db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });

      const categoryIds = [body.incomeCategoryId, ...seenExpenseIds];
      const foundCategories = await this.repo.findCategoriesByIdsInSpace(tx, spaceContext.spaceId, categoryIds);
      const catMap = new Map(foundCategories.map((c) => [c.id, c]));

      const incomeCat = catMap.get(body.incomeCategoryId);
      if (!incomeCat) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Income category not found');
      }
      if (incomeCat.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Income category is archived');
      }
      if (incomeCat.type !== 'income') {
        throw new AppError(ErrorCodes.CATEGORY_TYPE_MISMATCH, 400, 'Rule source category must be an income category');
      }

      for (const line of body.lines) {
        const expCat = catMap.get(line.expenseCategoryId);
        if (!expCat) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Expense category not found');
        }
        if (expCat.status === 'archived') {
          throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, `Category "${expCat.name}" is archived`);
        }
        if (expCat.type !== 'expense') {
          throw new AppError(
            ErrorCodes.CATEGORY_TYPE_MISMATCH,
            400,
            'Rule lines must reference active expense categories'
          );
        }
      }

      const activeRule = await this.repo.findActiveRule(tx, spaceContext.spaceId);
      let nextStatus: 'active' | 'scheduled' = 'active';
      let effectiveMonth = currentWibMonth;
      let activatedAt: Date | null = now;

      if (activeRule) {
        const existingScheduled = await this.repo.findScheduledRule(tx, spaceContext.spaceId);
        if (existingScheduled) {
          await this.repo.cancelRule(tx, spaceContext.spaceId, existingScheduled.id, now);
        }
        nextStatus = 'scheduled';
        effectiveMonth = getNextYearMonth(currentWibMonth);
        activatedAt = null;
      }

      const created = await this.repo.createRuleWithLines(tx, {
        spaceId: spaceContext.spaceId,
        incomeCategoryId: body.incomeCategoryId,
        status: nextStatus,
        effectiveMonth,
        activatedAt,
        createdBy: actor.id,
        lines: body.lines
      });

      const lines = body.lines.map((line) => ({
        expenseCategoryId: line.expenseCategoryId,
        categoryName: catMap.get(line.expenseCategoryId)!.name,
        percentage: line.percentage
      }));

      return toRuleDto(created, lines);
    });
  }

  async cancelScheduledRule(spaceContext: SpaceContext, actor: AuthUser): Promise<{ deleted: true; id: string }> {
    const db = await this.dbProvider();
    const now = new Date();

    return db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, spaceContext.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, spaceContext.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const scheduled = await this.repo.findScheduledRule(tx, spaceContext.spaceId);
      if (!scheduled) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'No scheduled budgeting rule exists');
      }

      await this.repo.cancelRule(tx, spaceContext.spaceId, scheduled.id, now);
      return { deleted: true, id: scheduled.id };
    });
  }
}
