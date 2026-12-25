import { and, desc, eq, lt, sql } from 'drizzle-orm';
import {
  assetTrades,
  categories,
  DbExecutor,
  debtLoanEvents,
  monthlyCategoryBudgets,
  monthlySummarySnapshots,
  SnapshotCategoryItem,
  transactions
} from '../../db';
import { calculateDanaSisaUsagePct } from '../../shared/money/idr';

export interface MonthlySummaryDto {
  yearMonth: string;
  source: 'live' | 'snapshot';
  totalRegularIncome: number;
  totalRegularExpense: number;
  netRegularCashflow: number;
  totalAssetPurchases: number;
  totalAssetSales: number;
  debtLoanFlows: {
    totalBorrowed: number;
    totalDebtRepaid: number;
    totalLent: number;
    totalLoanCollected: number;
  };
  danaSisa: {
    openingBalance: number;
    inflows: number;
    spent: number;
    rolloverIn: number;
    closingBalance: number;
    usagePct: number;
  };
  categoryBreakdown: SnapshotCategoryItem[];
}

export class SummariesRepository {
  async findSnapshotByMonth(db: DbExecutor, spaceId: string, yearMonth: string) {
    const [row] = await db
      .select()
      .from(monthlySummarySnapshots)
      .where(and(eq(monthlySummarySnapshots.spaceId, spaceId), eq(monthlySummarySnapshots.yearMonth, yearMonth)))
      .limit(1);
    return row ?? null;
  }

  async upsertMonthlySummarySnapshot(
    tx: DbExecutor,
    spaceId: string,
    summary: MonthlySummaryDto,
    now: Date
  ): Promise<void> {
    await tx
      .insert(monthlySummarySnapshots)
      .values({
        spaceId,
        yearMonth: summary.yearMonth,
        totalRegularIncome: summary.totalRegularIncome,
        totalRegularExpense: summary.totalRegularExpense,
        totalAssetPurchases: summary.totalAssetPurchases,
        totalAssetSales: summary.totalAssetSales,
        totalBorrowed: summary.debtLoanFlows.totalBorrowed,
        totalDebtRepaid: summary.debtLoanFlows.totalDebtRepaid,
        totalLent: summary.debtLoanFlows.totalLent,
        totalLoanCollected: summary.debtLoanFlows.totalLoanCollected,
        danaSisaOpening: summary.danaSisa.openingBalance,
        danaSisaInflows: summary.danaSisa.inflows,
        danaSisaSpent: summary.danaSisa.spent,
        danaSisaRolloverIn: summary.danaSisa.rolloverIn,
        danaSisaClosing: summary.danaSisa.closingBalance,
        danaSisaUsagePct: summary.danaSisa.usagePct.toFixed(2),
        categoryBreakdown: summary.categoryBreakdown,
        sealedAt: now
      })
      .onConflictDoUpdate({
        target: [monthlySummarySnapshots.spaceId, monthlySummarySnapshots.yearMonth],
        set: {
          totalRegularIncome: summary.totalRegularIncome,
          totalRegularExpense: summary.totalRegularExpense,
          totalAssetPurchases: summary.totalAssetPurchases,
          totalAssetSales: summary.totalAssetSales,
          totalBorrowed: summary.debtLoanFlows.totalBorrowed,
          totalDebtRepaid: summary.debtLoanFlows.totalDebtRepaid,
          totalLent: summary.debtLoanFlows.totalLent,
          totalLoanCollected: summary.debtLoanFlows.totalLoanCollected,
          danaSisaOpening: summary.danaSisa.openingBalance,
          danaSisaInflows: summary.danaSisa.inflows,
          danaSisaSpent: summary.danaSisa.spent,
          danaSisaRolloverIn: summary.danaSisa.rolloverIn,
          danaSisaClosing: summary.danaSisa.closingBalance,
          danaSisaUsagePct: summary.danaSisa.usagePct.toFixed(2),
          categoryBreakdown: summary.categoryBreakdown,
          sealedAt: now,
          updatedAt: now
        }
      });
  }

  async computeMonthlySummaryLive(
    db: DbExecutor,
    spaceId: string,
    yearMonth: string,
    inExistingTx = false
  ): Promise<MonthlySummaryDto> {
    const runQueries = async (runner: DbExecutor): Promise<MonthlySummaryDto> => {
      // Single sequential pass inside REPEATABLE READ eliminates both pool saturation (max: 3) and MVCC read skew
      const txByTypeAndCat = await runner
        .select({
          type: transactions.type,
          categoryId: transactions.categoryId,
          categoryName: categories.name,
          total: sql<number>`coalesce(sum(${transactions.amount}), 0)`
        })
        .from(transactions)
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .where(
          and(
            eq(transactions.spaceId, spaceId),
            eq(transactions.yearMonth, yearMonth),
            eq(transactions.isDeleted, false)
          )
        )
        .groupBy(transactions.type, transactions.categoryId, categories.name);

      const assetRows = await runner
        .select({
          side: assetTrades.side,
          total: sql<number>`coalesce(sum(${assetTrades.totalAmount}), 0)`
        })
        .from(assetTrades)
        .where(and(eq(assetTrades.spaceId, spaceId), eq(assetTrades.yearMonth, yearMonth)))
        .groupBy(assetTrades.side);

      const debtRows = await runner
        .select({
          kind: debtLoanEvents.kind,
          total: sql<number>`coalesce(sum(${debtLoanEvents.amount}), 0)`
        })
        .from(debtLoanEvents)
        .where(and(eq(debtLoanEvents.spaceId, spaceId), eq(debtLoanEvents.yearMonth, yearMonth)))
        .groupBy(debtLoanEvents.kind);

      const danaSisaCat = await runner
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.spaceId, spaceId), eq(categories.isSystem, true)))
        .limit(1);

      let totalRegularIncome = 0;
      let totalRegularExpense = 0;
      const categoryBreakdown: SnapshotCategoryItem[] = [];

      for (const row of txByTypeAndCat) {
        const amt = Number(row.total);
        if (row.type === 'income') {
          totalRegularIncome += amt;
        } else if (row.type === 'expense') {
          totalRegularExpense += amt;
          categoryBreakdown.push({
            categoryId: row.categoryId,
            categoryName: row.categoryName ?? 'Unknown Category',
            totalExpense: amt
          });
        }
      }

      categoryBreakdown.sort((a, b) => b.totalExpense - a.totalExpense || a.categoryName.localeCompare(b.categoryName));

      let totalAssetPurchases = 0;
      let totalAssetSales = 0;
      for (const row of assetRows) {
        if (row.side === 'buy') totalAssetPurchases = Number(row.total);
        if (row.side === 'sell') totalAssetSales = Number(row.total);
      }

      let totalBorrowed = 0;
      let totalDebtRepaid = 0;
      let totalLent = 0;
      let totalLoanCollected = 0;
      for (const row of debtRows) {
        if (row.kind === 'borrow') totalBorrowed = Number(row.total);
        if (row.kind === 'debt_repayment') totalDebtRepaid = Number(row.total);
        if (row.kind === 'lend') totalLent = Number(row.total);
        if (row.kind === 'loan_repayment') totalLoanCollected = Number(row.total);
      }

      let openingBalance = 0;
      let inflows = 0;
      let spent = 0;
      let rolloverIn = 0;
      let closingBalance = 0;

      const dsId = danaSisaCat[0]?.id;
      if (dsId) {
        const [dsRow] = await runner
          .select()
          .from(monthlyCategoryBudgets)
          .where(
            and(
              eq(monthlyCategoryBudgets.spaceId, spaceId),
              eq(monthlyCategoryBudgets.yearMonth, yearMonth),
              eq(monthlyCategoryBudgets.categoryId, dsId)
            )
          )
          .limit(1);

        if (dsRow) {
          openingBalance = Number(dsRow.openingBalance);
          inflows = Number(dsRow.allocatedAmount);
          spent = Number(dsRow.spentAmount);
          rolloverIn = Number(dsRow.rolloverInAmount);
          closingBalance = Number(dsRow.remainingBalance);
        } else {
          const [prior] = await runner
            .select({ remainingBalance: monthlyCategoryBudgets.remainingBalance })
            .from(monthlyCategoryBudgets)
            .where(
              and(
                eq(monthlyCategoryBudgets.spaceId, spaceId),
                eq(monthlyCategoryBudgets.categoryId, dsId),
                lt(monthlyCategoryBudgets.yearMonth, yearMonth)
              )
            )
            .orderBy(desc(monthlyCategoryBudgets.yearMonth))
            .limit(1);
          openingBalance = prior ? Number(prior.remainingBalance) : 0;
          closingBalance = openingBalance;
        }
      }

      return {
        yearMonth,
        source: 'live',
        totalRegularIncome,
        totalRegularExpense,
        netRegularCashflow: totalRegularIncome - totalRegularExpense,
        totalAssetPurchases,
        totalAssetSales,
        debtLoanFlows: {
          totalBorrowed,
          totalDebtRepaid,
          totalLent,
          totalLoanCollected
        },
        danaSisa: {
          openingBalance,
          inflows,
          spent,
          rolloverIn,
          closingBalance,
          usagePct: calculateDanaSisaUsagePct(openingBalance, inflows, spent)
        },
        categoryBreakdown
      };
    };

    if (!inExistingTx && 'transaction' in db && typeof db.transaction === 'function') {
      return (db as { transaction: (...args: unknown[]) => Promise<MonthlySummaryDto> }).transaction(
        async (tx: DbExecutor) => runQueries(tx),
        { isolationLevel: 'repeatable read', accessMode: 'read only' }
      );
    }

    return runQueries(db);
  }
}
