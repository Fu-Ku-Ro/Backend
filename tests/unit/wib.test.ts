import { describe, expect, it } from 'vitest';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import {
  assertDateInOpenWibMonth,
  getLastDayOfMonth,
  getNextYearMonth,
  getPreviousYearMonth,
  isLastDayOfWibMonth,
  isOverdueWib,
  normalizeDayOfMonth,
  toWibDateString,
  toWibYearMonth
} from '../../src/shared/time/wib';

function expectAppError(fn: () => unknown, code: string, statusCode: number): void {
  expect(fn).toThrowError(expect.objectContaining({ name: 'AppError', code, statusCode }));
}

describe('WIB calendar and period-lock utilities', () => {
  it('converts UTC timestamps around midnight WIB (UTC+7) cleanly', () => {
    // 16:59 UTC on Nov 30 is 23:59 WIB on Nov 30
    const monthEndUtc = new Date('2026-11-30T16:59:00.000Z');
    expect(toWibDateString(monthEndUtc)).toBe('2026-11-30');
    expect(toWibYearMonth(monthEndUtc)).toBe('2026-11');

    // 17:05 UTC on Nov 30 is 00:05 WIB on Dec 1
    const nextMonthUtc = new Date('2026-11-30T17:05:00.000Z');
    expect(toWibDateString(nextMonthUtc)).toBe('2026-12-01');
    expect(toWibYearMonth(nextMonthUtc)).toBe('2026-12');
  });

  it('computes last day of month including leap years and checks last WIB day', () => {
    expect(getLastDayOfMonth(2024, 2)).toBe(29);
    expect(getLastDayOfMonth(2026, 2)).toBe(28);
    expect(getLastDayOfMonth(2026, 4)).toBe(30);
    expect(getLastDayOfMonth(2026, 12)).toBe(31);

    expect(isLastDayOfWibMonth(new Date('2026-11-30T16:59:00.000Z'))).toBe(true);
    expect(isLastDayOfWibMonth(new Date('2026-11-30T17:05:00.000Z'))).toBe(false);
  });

  it('normalizes recurring dayOfMonth 29..31 onto short months in WIB', () => {
    expect(normalizeDayOfMonth(2026, 2, 31)).toBe('2026-02-28');
    expect(normalizeDayOfMonth(2024, 2, 31)).toBe('2024-02-29');
    expect(normalizeDayOfMonth(2026, 4, 31)).toBe('2026-04-30');
    expect(normalizeDayOfMonth(2026, 11, 5)).toBe('2026-11-05');
  });

  it('navigates previous and next year-month across year boundaries', () => {
    expect(getPreviousYearMonth('2026-01')).toBe('2025-12');
    expect(getNextYearMonth('2025-12')).toBe('2026-01');
  });

  it('enforces open WIB month period lock and rejects future dates', () => {
    const now = new Date('2026-11-15T10:00:00.000Z'); // 2026-11-15 17:00 WIB

    expect(() => assertDateInOpenWibMonth('2026-11-01', now)).not.toThrow();
    expect(() => assertDateInOpenWibMonth('2026-11-15', now)).not.toThrow();

    expectAppError(() => assertDateInOpenWibMonth('2026-10-31', now), ErrorCodes.PERIOD_LOCKED, 422);
    expectAppError(() => assertDateInOpenWibMonth('2026-11-16', now), ErrorCodes.FUTURE_DATE_NOT_ALLOWED, 422);
  });

  it('derives overdue debt/loan status in WIB', () => {
    expect(isOverdueWib('active', '2026-11-26', '2026-11-27')).toBe(true);
    expect(isOverdueWib('active', '2026-11-27', '2026-11-27')).toBe(false);
    expect(isOverdueWib('completed', '2026-11-20', '2026-11-27')).toBe(false);
    expect(isOverdueWib('active', null, '2026-11-27')).toBe(false);
  });
});
