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
  return parts;
}

function addDaysToCalendarDate(dateStr: string, days: number): string {
  const { year, month, day } = parseCalendarDate(dateStr, 'date');
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getDayOfWeekFromCalendarDate(dateStr: string): number {
  const { year, month, day } = parseCalendarDate(dateStr, 'date');
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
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
