import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import { formatDecimal8, parseDecimal8 } from './decimal';

export interface RuleLineInput {
  expenseCategoryId: string;
  percentage: number;
}

export interface RuleAllocationResult {
  allocations: Array<{ expenseCategoryId: string; amount: number }>;
  danaSisaRemainder: number;
}

export interface FifoContractInput {
  id: string;
  remainingBalance: number;
  createdAt: Date;
}

export interface FifoAllocationResult {
  contractId: string;
  appliedAmount: number;
  newRemainingBalance: number;
  completed: boolean;
}

export interface AssetCostReductionResult {
  costRemoved: number;
  remainingQty: string;
  remainingCostBasis: number;
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function assertSafeNonNegativeInt(value: number, fieldName: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, `${fieldName} must be a non-negative safe integer`);
  }
}

/**
 * Safely adds two non-negative IDR integer amounts, rejecting overflow past Number.MAX_SAFE_INTEGER.
 */
export function assertSafeIdrSum(a: number, b: number, fieldName = 'amount'): number {
  assertSafeNonNegativeInt(a, fieldName);
  assertSafeNonNegativeInt(b, fieldName);
  const sum = BigInt(a) + BigInt(b);
  if (sum > MAX_SAFE_BIGINT) {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      422,
      `${fieldName} exceeds maximum safe IDR integer (${Number.MAX_SAFE_INTEGER})`
    );
  }
  return Number(sum);
}

/**
 * Allocates income by Budgeting Rule percentages using floor rounding, routing remainder to "Dana Sisa".
 */
export function allocateByBudgetingRule(incomeAmount: number, lines: RuleLineInput[]): RuleAllocationResult {
  assertSafeNonNegativeInt(incomeAmount, 'incomeAmount');
  if (incomeAmount === 0) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Income amount must be greater than zero');
  }
  if (lines.length === 0) {
    throw new AppError(ErrorCodes.BUDGET_RULE_SUM_INVALID, 400, 'Budgeting rule must contain at least one line');
  }

  let pctSum = 0;
  for (const line of lines) {
    if (!Number.isInteger(line.percentage) || line.percentage < 1 || line.percentage > 100) {
      throw new AppError(
        ErrorCodes.BUDGET_RULE_SUM_INVALID,
        400,
        'Rule percentage must be an integer between 1 and 100'
      );
    }
    pctSum += line.percentage;
  }

  if (pctSum !== 100) {
    throw new AppError(ErrorCodes.BUDGET_RULE_SUM_INVALID, 400, 'Budgeting rule percentages must sum strictly to 100');
  }

  const totalBig = BigInt(incomeAmount);
  let allocatedBig = 0n;
  const allocations = lines.map((line) => {
    const share = (totalBig * BigInt(line.percentage)) / 100n;
    allocatedBig += share;
    return {
      expenseCategoryId: line.expenseCategoryId,
      amount: Number(share)
    };
  });

  const remainder = Number(totalBig - allocatedBig);
  return { allocations, danaSisaRemainder: remainder };
}

/**
 * Computes monthly-window "Dana Sisa" usage percentage rounded half-up to 2 decimals using exact BigInt arithmetic.
 */
export function calculateDanaSisaUsagePct(
  openingBalance: number,
  inflowsInMonth: number,
  spentInMonth: number
): number {
  assertSafeNonNegativeInt(openingBalance, 'openingBalance');
  assertSafeNonNegativeInt(inflowsInMonth, 'inflowsInMonth');
  assertSafeNonNegativeInt(spentInMonth, 'spentInMonth');

  const available = BigInt(openingBalance) + BigInt(inflowsInMonth);
  if (available === 0n) {
    return 0;
  }
  const hundredths = (BigInt(spentInMonth) * 20_000n + available) / (2n * available);
  return Number(hundredths) / 100;
}

/**
 * Returns true when monthly category spend reaches >= 80% and warning has not yet been emitted.
 */
export function shouldTriggerBudgetWarning(
  allocatedInMonth: number,
  newSpentInMonth: number,
  warningNotified: boolean
): boolean {
  if (warningNotified || allocatedInMonth <= 0) {
    return false;
  }
  return BigInt(newSpentInMonth) * 100n >= BigInt(allocatedInMonth) * 80n;
}

/**
 * Allocates single-party debt or loan settlement oldest-first (FIFO) and forbids overpayment.
 */
export function computeFifoAllocations(amount: number, contracts: FifoContractInput[]): FifoAllocationResult[] {
  assertSafeNonNegativeInt(amount, 'amount');
  if (amount <= 0) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Settlement amount must be positive');
  }

  const ordered = [...contracts]
    .filter((c) => c.remainingBalance > 0)
    .sort((a, b) => {
      const diff = a.createdAt.getTime() - b.createdAt.getTime();
      if (diff !== 0) return diff;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });

  const totalRemainingBig = ordered.reduce((acc, c) => acc + BigInt(c.remainingBalance), 0n);
  if (ordered.length === 0 || totalRemainingBig === 0n) {
    throw new AppError(
      ErrorCodes.NO_ACTIVE_OBLIGATIONS,
      422,
      'Target party has no active obligations in this direction'
    );
  }

  if (BigInt(amount) > totalRemainingBig) {
    throw new AppError(
      ErrorCodes.DEBT_OVERPAYMENT_REJECTED,
      422,
      'Payment amount exceeds total active remaining balance for this party',
      { availableRemaining: Number(totalRemainingBig), requested: amount }
    );
  }

  let left = amount;
  const allocations: FifoAllocationResult[] = [];
  for (const contract of ordered) {
    if (left === 0) break;
    const appliedAmount = Math.min(left, contract.remainingBalance);
    const newRemainingBalance = contract.remainingBalance - appliedAmount;
    left -= appliedAmount;
    allocations.push({
      contractId: contract.id,
      appliedAmount,
      newRemainingBalance,
      completed: newRemainingBalance === 0
    });
  }

  return allocations;
}

/**
 * Computes proportional average-cost reduction when selling part or all of an asset holding.
 */
export function computeAssetSaleCostReduction(
  holdingQtyStr: string,
  totalCostBasis: number,
  qtySoldStr: string
): AssetCostReductionResult {
  assertSafeNonNegativeInt(totalCostBasis, 'totalCostBasis');

  const holdingQty = parseDecimal8(holdingQtyStr);
  const qtySold = parseDecimal8(qtySoldStr);

  if (qtySold <= 0n) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Sold quantity must be greater than zero');
  }
  if (qtySold > holdingQty) {
    throw new AppError(ErrorCodes.ASSET_OVERSELL_REJECTED, 422, 'Sold quantity exceeds owned asset holding quantity');
  }

  if (qtySold === holdingQty) {
    return {
      costRemoved: totalCostBasis,
      remainingQty: formatDecimal8(0n),
      remainingCostBasis: 0
    };
  }

  const costRemovedBig = (BigInt(totalCostBasis) * qtySold) / holdingQty;
  const costRemoved = Number(costRemovedBig);
  return {
    costRemoved,
    remainingQty: formatDecimal8(holdingQty - qtySold),
    remainingCostBasis: totalCostBasis - costRemoved
  };
}

/**
 * Validates mandatory "Dana Sisa" expense notes (>= 3 non-whitespace characters).
 */
export function hasValidDanaSisaNote(note: string | null | undefined): boolean {
  if (typeof note !== 'string') {
    return false;
  }
  const nonWhitespaceCount = note.replace(/\s+/g, '').length;
  return nonWhitespaceCount >= 3;
}
