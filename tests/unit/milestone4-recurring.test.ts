import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { computeInitialNextRunDateWib, computeNextRunDateWib } from '../../src/shared/time/recurring';

describe('WIB recurring schedule date helpers', () => {
  it('computes initial and subsequent daily run dates cleanly', () => {
    expect(
      computeInitialNextRunDateWib({
        frequency: 'daily',
        startDate: '2026-11-30'
      })
    ).toBe('2026-11-30');

    expect(
      computeNextRunDateWib({
        frequency: 'daily',
        currentRunDate: '2026-11-30'
      })
    ).toBe('2026-12-01');
  });

  it('aligns initial weekly run date on or after startDate and advances by 7 days', () => {
    // 2026-11-30 is Monday (dayOfWeek = 1)
    expect(
      computeInitialNextRunDateWib({
        frequency: 'weekly',
        startDate: '2026-11-30',
        dayOfWeek: 3
      })
    ).toBe('2026-12-02');

    expect(
      computeInitialNextRunDateWib({
        frequency: 'weekly',
        startDate: '2026-11-30',
        dayOfWeek: 1
      })
    ).toBe('2026-11-30');

    expect(
      computeNextRunDateWib({
        frequency: 'weekly',
        currentRunDate: '2026-12-02',
        dayOfWeek: 3
      })
    ).toBe('2026-12-09');
  });

  it('normalizes monthly dayOfMonth 29..31 in short months without losing target day', () => {
    expect(
      computeInitialNextRunDateWib({
        frequency: 'monthly',
        startDate: '2026-02-01',
        dayOfMonth: 31
      })
    ).toBe('2026-02-28');

    // Advances from Feb 28 to Mar 31 then Apr 30 because dayOfMonth stays 31
    expect(
      computeNextRunDateWib({
        frequency: 'monthly',
        currentRunDate: '2026-02-28',
        dayOfMonth: 31
      })
    ).toBe('2026-03-31');

    expect(
      computeNextRunDateWib({
        frequency: 'monthly',
        currentRunDate: '2026-03-31',
        dayOfMonth: 31
      })
    ).toBe('2026-04-30');

    // Roll forward to next month if normalized candidate is before startDate
    expect(
      computeInitialNextRunDateWib({
        frequency: 'monthly',
        startDate: '2026-01-20',
        dayOfMonth: 15
      })
    ).toBe('2026-02-15');
  });

  it('handles yearly Feb 29 leap year and non-leap year normalization', () => {
    expect(
      computeInitialNextRunDateWib({
        frequency: 'yearly',
        startDate: '2024-01-01',
        monthOfYear: 2,
        dayOfMonth: 29
      })
    ).toBe('2024-02-29');

    expect(
      computeNextRunDateWib({
        frequency: 'yearly',
        currentRunDate: '2024-02-29',
        monthOfYear: 2,
        dayOfMonth: 29
      })
    ).toBe('2025-02-28');

    expect(
      computeNextRunDateWib({
        frequency: 'yearly',
        currentRunDate: '2027-02-28',
        monthOfYear: 2,
        dayOfMonth: 29
      })
    ).toBe('2028-02-29');
  });

  it('returns null when next run exceeds endDate and throws on unreachable initial run', () => {
    expect(
      computeNextRunDateWib({
        frequency: 'monthly',
        currentRunDate: '2026-11-30',
        dayOfMonth: 30,
        endDate: '2026-12-15'
      })
    ).toBeNull();

    expect(() =>
      computeInitialNextRunDateWib({
        frequency: 'monthly',
        startDate: '2026-11-20',
        dayOfMonth: 10,
        endDate: '2026-11-25'
      })
    ).toThrowError(AppError);

    try {
      computeInitialNextRunDateWib({
        frequency: 'monthly',
        startDate: '2026-11-20',
        dayOfMonth: 10,
        endDate: '2026-11-25'
      });
    } catch (err) {
      expect((err as AppError).code).toBe(ErrorCodes.RECURRING_INVALID_SCHEDULE);
    }
  });
});
