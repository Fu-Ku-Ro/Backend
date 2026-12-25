import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import { getNextYearMonth, normalizeDayOfMonth, parseWibCalendarDate } from './wib';

export type RecurringFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface ComputeInitialNextRunInput {
  frequency: RecurringFrequency;
  startDate: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  monthOfYear?: number | null;
  endDate?: string | null;
}

export interface ComputeNextRunInput {
  frequency: RecurringFrequency;
  currentRunDate: string;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  monthOfYear?: number | null;
  endDate?: string | null;
}

function parseCalendarDate(value: string, label: string): { year: number; month: number; day: number } {
  const parts = parseWibCalendarDate(value);
  if (!parts) {
    throw new AppError(ErrorCodes.RECURRING_INVALID_SCHEDULE, 400, `${label} must be a valid YYYY-MM-DD date`);
  }
  if (parts.year < 2020) {
    throw new AppError(ErrorCodes.RECURRING_INVALID_SCHEDULE, 400, `${label} must be in year 2020 or later`);
  }
  return parts;
}

function addDaysToCalendarDate(dateStr: string, days: number): string {
  const { year, month, day } = parseCalendarDate(dateStr, 'date');
  const shifted = new Date(0);
  shifted.setUTCFullYear(year, month - 1, day + days);
  const y = String(shifted.getUTCFullYear()).padStart(4, '0');
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDayOfWeekFromCalendarDate(dateStr: string): number {
  const { year, month, day } = parseCalendarDate(dateStr, 'date');
  const dt = new Date(0);
  dt.setUTCFullYear(year, month - 1, day);
  return dt.getUTCDay();
}

function assertWeeklyDay(dayOfWeek: number | null | undefined): number {
  if (dayOfWeek === undefined || dayOfWeek === null || !Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
    throw new AppError(
      ErrorCodes.RECURRING_INVALID_SCHEDULE,
      400,
      'Weekly recurring schedule requires dayOfWeek between 0 (Sunday) and 6 (Saturday)'
    );
  }
  return dayOfWeek;
}

function assertMonthlyDay(dayOfMonth: number | null | undefined): number {
  if (
    dayOfMonth === undefined ||
    dayOfMonth === null ||
    !Number.isInteger(dayOfMonth) ||
    dayOfMonth < 1 ||
    dayOfMonth > 31
  ) {
    throw new AppError(
      ErrorCodes.RECURRING_INVALID_SCHEDULE,
      400,
      'Monthly recurring schedule requires dayOfMonth between 1 and 31'
    );
  }
  return dayOfMonth;
}

function assertYearlyFields(
  monthOfYear: number | null | undefined,
  dayOfMonth: number | null | undefined
): { monthOfYear: number; dayOfMonth: number } {
  if (
    monthOfYear === undefined ||
    monthOfYear === null ||
    !Number.isInteger(monthOfYear) ||
    monthOfYear < 1 ||
    monthOfYear > 12
  ) {
    throw new AppError(
      ErrorCodes.RECURRING_INVALID_SCHEDULE,
      400,
      'Yearly recurring schedule requires monthOfYear between 1 and 12'
    );
  }
  return { monthOfYear, dayOfMonth: assertMonthlyDay(dayOfMonth) };
}

/**
 * Computes the first valid WIB run date (>= startDate) for a recurring schedule.
 */
export function computeInitialNextRunDateWib(input: ComputeInitialNextRunInput): string {
  const start = parseCalendarDate(input.startDate, 'startDate');
  if (input.endDate !== undefined && input.endDate !== null) {
    parseCalendarDate(input.endDate, 'endDate');
    if (input.endDate < input.startDate) {
      throw new AppError(ErrorCodes.RECURRING_INVALID_SCHEDULE, 400, 'endDate cannot be earlier than startDate');
    }
  }

  let candidate: string;
  switch (input.frequency) {
    case 'daily': {
      candidate = input.startDate;
      break;
    }
    case 'weekly': {
      const targetDow = assertWeeklyDay(input.dayOfWeek);
      const startDow = getDayOfWeekFromCalendarDate(input.startDate);
      const deltaDays = (targetDow - startDow + 7) % 7;
      candidate = addDaysToCalendarDate(input.startDate, deltaDays);
      break;
    }
    case 'monthly': {
      const targetDom = assertMonthlyDay(input.dayOfMonth);
      candidate = normalizeDayOfMonth(start.year, start.month, targetDom);
      if (candidate < input.startDate) {
        const nextMonthStr = getNextYearMonth(input.startDate.slice(0, 7));
        const [ny, nm] = nextMonthStr.split('-').map(Number);
        candidate = normalizeDayOfMonth(ny, nm, targetDom);
      }
      break;
    }
    case 'yearly': {
      const { monthOfYear, dayOfMonth } = assertYearlyFields(input.monthOfYear, input.dayOfMonth);
      candidate = normalizeDayOfMonth(start.year, monthOfYear, dayOfMonth);
      if (candidate < input.startDate) {
        candidate = normalizeDayOfMonth(start.year + 1, monthOfYear, dayOfMonth);
      }
      break;
    }
  }

  if (input.endDate !== undefined && input.endDate !== null && candidate > input.endDate) {
    throw new AppError(ErrorCodes.RECURRING_INVALID_SCHEDULE, 400, 'Schedule has no valid occurrence before endDate');
  }

  return candidate;
}

/**
 * Advances to the next valid WIB run date strictly after currentRunDate, or null past endDate.
 */
export function computeNextRunDateWib(input: ComputeNextRunInput): string | null {
  const current = parseCalendarDate(input.currentRunDate, 'currentRunDate');
  if (input.endDate !== undefined && input.endDate !== null) {
    parseCalendarDate(input.endDate, 'endDate');
  }

  let nextDate: string;
  switch (input.frequency) {
    case 'daily': {
      nextDate = addDaysToCalendarDate(input.currentRunDate, 1);
      break;
    }
    case 'weekly': {
      if (input.dayOfWeek !== undefined && input.dayOfWeek !== null) {
        const targetDow = assertWeeklyDay(input.dayOfWeek);
        const curDow = getDayOfWeekFromCalendarDate(input.currentRunDate);
        const delta = (targetDow - curDow + 7) % 7 || 7;
        nextDate = addDaysToCalendarDate(input.currentRunDate, delta);
      } else {
        nextDate = addDaysToCalendarDate(input.currentRunDate, 7);
      }
      break;
    }
    case 'monthly': {
      const targetDom = assertMonthlyDay(input.dayOfMonth);
      const nextMonthStr = getNextYearMonth(input.currentRunDate.slice(0, 7));
      const [ny, nm] = nextMonthStr.split('-').map(Number);
      nextDate = normalizeDayOfMonth(ny, nm, targetDom);
      break;
    }
    case 'yearly': {
      const { monthOfYear, dayOfMonth } = assertYearlyFields(input.monthOfYear, input.dayOfMonth);
      nextDate = normalizeDayOfMonth(current.year + 1, monthOfYear, dayOfMonth);
      break;
    }
  }

  if (input.endDate !== undefined && input.endDate !== null && nextDate > input.endDate) {
    return null;
  }

  return nextDate;
}

export interface AdvanceRunDateInput {
  frequency: RecurringFrequency;
  currentRunDate: string;
  minDate: string;
  inclusive: boolean;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  monthOfYear?: number | null;
  endDate?: string | null;
}

/**
 * Jumps in O(1) time to the first valid WIB recurring date >= minDate (inclusive)
 * or strictly > minDate (exclusive), preventing unbounded while-loop CPU stalls.
 */
export function advanceRunDateToAtLeastWib(input: AdvanceRunDateInput): string | null {
  parseCalendarDate(input.currentRunDate, 'currentRunDate');
  parseCalendarDate(input.minDate, 'minDate');
  if (input.endDate !== undefined && input.endDate !== null) {
    parseCalendarDate(input.endDate, 'endDate');
  }

  const satisfiesBound = (candidate: string) =>
    input.inclusive ? candidate >= input.minDate : candidate > input.minDate;

  let nextDate: string;
  if (satisfiesBound(input.currentRunDate)) {
    nextDate = input.currentRunDate;
  } else {
    const targetDate = input.inclusive ? input.minDate : addDaysToCalendarDate(input.minDate, 1);
    const targetParts = parseCalendarDate(targetDate, 'targetDate');

    switch (input.frequency) {
      case 'daily': {
        nextDate = targetDate;
        break;
      }
      case 'weekly': {
        const targetDow =
          input.dayOfWeek !== undefined && input.dayOfWeek !== null
            ? assertWeeklyDay(input.dayOfWeek)
            : getDayOfWeekFromCalendarDate(input.currentRunDate);
        const curDow = getDayOfWeekFromCalendarDate(targetDate);
        const delta = (targetDow - curDow + 7) % 7;
        nextDate = addDaysToCalendarDate(targetDate, delta);
        break;
      }
      case 'monthly': {
        const targetDom = assertMonthlyDay(input.dayOfMonth);
        let candidate = normalizeDayOfMonth(targetParts.year, targetParts.month, targetDom);
        if (candidate < targetDate) {
          const nextMonthStr = getNextYearMonth(targetDate.slice(0, 7));
          const [ny, nm] = nextMonthStr.split('-').map(Number);
          candidate = normalizeDayOfMonth(ny, nm, targetDom);
        }
        nextDate = candidate;
        break;
      }
      case 'yearly': {
        const { monthOfYear, dayOfMonth } = assertYearlyFields(input.monthOfYear, input.dayOfMonth);
        let candidate = normalizeDayOfMonth(targetParts.year, monthOfYear, dayOfMonth);
        if (candidate < targetDate) {
          candidate = normalizeDayOfMonth(targetParts.year + 1, monthOfYear, dayOfMonth);
        }
        nextDate = candidate;
        break;
      }
    }
  }

  if (input.endDate !== undefined && input.endDate !== null && nextDate > input.endDate) {
    return null;
  }

  return nextDate;
}
