import { describe, expect, it } from 'vitest';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { addDecimal8, formatDecimal8, parseDecimal8 } from '../../src/shared/money/decimal';
import {
  allocateByBudgetingRule,
  calculateDanaSisaUsagePct,
  computeAssetSaleCostReduction,
  computeFifoAllocations,
  hasValidDanaSisaNote,
  shouldTriggerBudgetWarning
} from '../../src/shared/money/idr';

function expectAppError(fn: () => unknown, code: string, statusCode: number): void {
  expect(fn).toThrowError(expect.objectContaining({ name: 'AppError', code, statusCode }));
}

describe('IDR budgeting, FIFO, asset math, and decimal precision', () => {
  it('allocates income by budgeting rule with floor rounding and remainder to Dana Sisa', () => {
    const result = allocateByBudgetingRule(10_000_001, [
      { expenseCategoryId: 'needs', percentage: 50 },
      { expenseCategoryId: 'wants', percentage: 33 },
      { expenseCategoryId: 'saving', percentage: 17 }
    ]);

    expect(result.allocations).toEqual([
      { expenseCategoryId: 'needs', amount: 5_000_000 },
      { expenseCategoryId: 'wants', amount: 3_300_000 },
      { expenseCategoryId: 'saving', amount: 1_700_000 }
    ]);
    expect(result.danaSisaRemainder).toBe(1);
  });

  it('rejects budgeting rule percentages that do not sum to 100', () => {
    expectAppError(
      () =>
        allocateByBudgetingRule(1_000_000, [
          { expenseCategoryId: 'needs', percentage: 60 },
          { expenseCategoryId: 'wants', percentage: 30 }
        ]),
      ErrorCodes.BUDGET_RULE_SUM_INVALID,
      400
    );
  });

  it('computes Dana Sisa monthly window usage percentage accurately with exact half-up BigInt rounding', () => {
    expect(calculateDanaSisaUsagePct(0, 0, 0)).toBe(0);
    expect(calculateDanaSisaUsagePct(500_000, 150_001, 200_000)).toBe(30.77);
    expect(calculateDanaSisaUsagePct(4_000, 0, 43)).toBe(1.08);
  });

  it('triggers budget warning once at >= 80% spend', () => {
    expect(shouldTriggerBudgetWarning(1_000_000, 799_999, false)).toBe(false);
    expect(shouldTriggerBudgetWarning(1_000_000, 800_000, false)).toBe(true);
    expect(shouldTriggerBudgetWarning(1_000_000, 900_000, true)).toBe(false);
    expect(shouldTriggerBudgetWarning(0, 0, false)).toBe(false);
  });

  it('allocates party-grouped debt/loan payments FIFO and rejects overpayment', () => {
    const contracts = [
      { id: 'c1', remainingBalance: 10_000, createdAt: new Date('2026-11-01T00:00:00Z') },
      { id: 'c2', remainingBalance: 6_000, createdAt: new Date('2026-11-02T00:00:00Z') }
    ];

    expect(computeFifoAllocations(15_000, contracts)).toEqual([
      { contractId: 'c1', appliedAmount: 10_000, newRemainingBalance: 0, completed: true },
      { contractId: 'c2', appliedAmount: 5_000, newRemainingBalance: 1_000, completed: false }
    ]);

    expectAppError(() => computeFifoAllocations(16_001, contracts), ErrorCodes.DEBT_OVERPAYMENT_REJECTED, 422);
    expectAppError(() => computeFifoAllocations(1_000, []), ErrorCodes.NO_ACTIVE_OBLIGATIONS, 422);
  });

  it('handles exact 8-decimal strings without float precision loss', () => {
    expect(formatDecimal8(parseDecimal8('0.00525'))).toBe('0.00525000');
    expect(addDecimal8('0.00525000', '0.00475000')).toBe('0.01000000');
    expect(() => parseDecimal8('-1')).toThrow();
    expect(() => parseDecimal8('0.123456789')).toThrow();
  });

  it('reduces asset cost basis proportionally on partial/full sale and rejects oversell', () => {
    expect(computeAssetSaleCostReduction('100.00000000', 1_000_000, '33.33333333')).toEqual({
      costRemoved: 333_333,
      remainingQty: '66.66666667',
      remainingCostBasis: 666_667
    });

    expect(computeAssetSaleCostReduction('10.00000000', 500_000, '10')).toEqual({
      costRemoved: 500_000,
      remainingQty: '0.00000000',
      remainingCostBasis: 0
    });

    expectAppError(
      () => computeAssetSaleCostReduction('10.00000000', 500_000, '10.00000001'),
      ErrorCodes.ASSET_OVERSELL_REJECTED,
      422
    );
  });

  it('requires >= 3 non-whitespace characters for Dana Sisa notes', () => {
    expect(hasValidDanaSisaNote(null)).toBe(false);
    expect(hasValidDanaSisaNote('')).toBe(false);
    expect(hasValidDanaSisaNote('   ')).toBe(false);
    expect(hasValidDanaSisaNote(' - ')).toBe(false);
    expect(hasValidDanaSisaNote('a b')).toBe(false);
    expect(hasValidDanaSisaNote('abc')).toBe(true);
    expect(hasValidDanaSisaNote('  obat demam  ')).toBe(true);
  });
});
