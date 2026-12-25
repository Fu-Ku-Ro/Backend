import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const YEAR_MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DATE_RE = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function toShiftedWibDate(date: Date): Date {
  return new Date(date.getTime() + WIB_OFFSET_MS);
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function pad4(value: number): string {
  return String(value).padStart(4, '0');
}

/**
 * Formats an instant into a fixed Asia/Jakarta (WIB, UTC+7) YYYY-MM-DD date string.
 */
export function toWibDateString(date: Date = new Date()): string {
  const shifted = toShiftedWibDate(date);
  const year = pad4(shifted.getUTCFullYear());
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  return `${year}-${month}-${day}`;
}

/**
 * Formats an instant into a fixed Asia/Jakarta (WIB, UTC+7) YYYY-MM month string.
 */
export function toWibYearMonth(date: Date = new Date()): string {
  return toWibDateString(date).slice(0, 7);
}

/**
 * Returns the number of calendar days in the given year and 1-based month.
 * Uses setUTCFullYear so years 0..99 are never coerced to 1900..1999.
 */
export function getLastDayOfMonth(year: number, month: number): number {
  const d = new Date(0);
  d.setUTCFullYear(year, month, 0);
  return d.getUTCDate();
}

/**
 * Returns true if the given instant falls on the last calendar day of its WIB month.
 */
export function isLastDayOfWibMonth(date: Date = new Date()): boolean {
  const wibDate = toWibDateString(date);
  const [yearStr, monthStr, dayStr] = wibDate.split('-');
  return Number(dayStr) === getLastDayOfMonth(Number(yearStr), Number(monthStr));
}

/**
 * Normalizes a recurring dayOfMonth (1..31) to the last valid day of short months in WIB.
 */
export function normalizeDayOfMonth(year: number, month: number, dayOfMonth: number): string {
  const clampedDay = Math.min(dayOfMonth, getLastDayOfMonth(year, month));
  return `${pad4(year)}-${pad2(month)}-${pad2(clampedDay)}`;
}

/**
 * Returns the previous YYYY-MM calendar month.
 */
export function getPreviousYearMonth(yearMonth: string): string {
  const match = YEAR_MONTH_RE.exec(yearMonth);
  if (!match) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Invalid YYYY-MM format');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month === 1 ? `${pad4(year - 1)}-12` : `${pad4(year)}-${pad2(month - 1)}`;
}

/**
 * Returns the next YYYY-MM calendar month.
 */
export function getNextYearMonth(yearMonth: string): string {
  const match = YEAR_MONTH_RE.exec(yearMonth);
  if (!match) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Invalid YYYY-MM format');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month === 12 ? `${pad4(year + 1)}-01` : `${pad4(year)}-${pad2(month + 1)}`;
}

/**
 * Parses a YYYY-MM-DD string into numeric components if it represents a valid calendar date, else null.
 */
export function parseWibCalendarDate(value: string): { year: number; month: number; day: number } | null {
  const parsed = DATE_RE.exec(value);
  if (!parsed) {
    return null;
  }
  const year = Number(parsed[1]);
  const month = Number(parsed[2]);
  const day = Number(parsed[3]);
  if (day > getLastDayOfMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

/**
 * Returns true when value matches YYYY-MM-DD and exists on the Gregorian calendar.
 */
export function isValidWibDateString(value: string): boolean {
  return parseWibCalendarDate(value) !== null;
}

/**
 * Enforces open WIB month period locking and rejects future dates.
 */
export function assertDateInOpenWibMonth(occurredDate: string, now: Date = new Date()): void {
  const parts = parseWibCalendarDate(occurredDate);
  if (!parts) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Invalid or non-existent YYYY-MM-DD date');
  }

  const todayWib = toWibDateString(now);
  const currentMonthWib = todayWib.slice(0, 7);
  const occurredMonth = occurredDate.slice(0, 7);

  if (occurredDate > todayWib) {
    throw new AppError(ErrorCodes.FUTURE_DATE_NOT_ALLOWED, 422, 'Future dates are not allowed in WIB');
  }

  if (occurredMonth < currentMonthWib) {
    throw new AppError(ErrorCodes.PERIOD_LOCKED, 422, 'Closed prior WIB months are immutable and locked');
  }
}

/**
 * Derives whether a debt or loan contract is overdue in WIB.
 */
export function isOverdueWib(
  status: 'active' | 'completed',
  dueDate: string | null,
  todayWib: string = toWibDateString()
): boolean {
  if (status !== 'active' || !dueDate) {
    return false;
  }
  return dueDate < todayWib;
}
