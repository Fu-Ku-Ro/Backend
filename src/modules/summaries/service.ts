import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { toWibYearMonth } from '../../shared/time/wib';
import { SpaceContext } from '../../shared/types/express';
import { MonthlySummaryDto, SummariesRepository } from './repository';

export class SummariesService {
  constructor(
    private readonly repo: SummariesRepository = new SummariesRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb
  ) {}

  async getMonthlySummary(spaceContext: SpaceContext, yearMonth: string): Promise<MonthlySummaryDto> {
    const db = await this.dbProvider();
    const currentWibMonth = toWibYearMonth();

    if (yearMonth > currentWibMonth) {
      throw new AppError(ErrorCodes.FUTURE_DATE_NOT_ALLOWED, 422, 'Summaries for future WIB months are not available');
    }

    // Check snapshot for prior months AND sealed current month (post 23:59 WIB month-end reset)
    const snapshot = await this.repo.findSnapshotByMonth(db, spaceContext.spaceId, yearMonth);
    if (snapshot) {
      return {
        yearMonth: snapshot.yearMonth,
        source: 'snapshot',
        totalRegularIncome: Number(snapshot.totalRegularIncome),
        totalRegularExpense: Number(snapshot.totalRegularExpense),
        netRegularCashflow: Number(snapshot.totalRegularIncome) - Number(snapshot.totalRegularExpense),
        totalAssetPurchases: Number(snapshot.totalAssetPurchases),
        totalAssetSales: Number(snapshot.totalAssetSales),
        debtLoanFlows: {
          totalBorrowed: Number(snapshot.totalBorrowed),
          totalDebtRepaid: Number(snapshot.totalDebtRepaid),
          totalLent: Number(snapshot.totalLent),
          totalLoanCollected: Number(snapshot.totalLoanCollected)
        },
        danaSisa: {
          openingBalance: Number(snapshot.danaSisaOpening),
          inflows: Number(snapshot.danaSisaInflows),
          spent: Number(snapshot.danaSisaSpent),
          rolloverIn: Number(snapshot.danaSisaRolloverIn),
          closingBalance: Number(snapshot.danaSisaClosing),
          usagePct: Number(snapshot.danaSisaUsagePct)
        },
        categoryBreakdown: snapshot.categoryBreakdown
      };
    }

    return this.repo.computeMonthlySummaryLive(db, spaceContext.spaceId, yearMonth);
  }
}
