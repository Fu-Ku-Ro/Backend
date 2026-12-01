import { z } from 'zod';
import { isValidWibDateString } from '../time/wib';

/**
 * Strict YYYY-MM-DD calendar date schema verifying real calendar days (rejects e.g. 2026-02-30).
 */
export const wibDateSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'Date must be in YYYY-MM-DD format')
  .refine((val) => isValidWibDateString(val), {
    message: 'Calendar date does not exist'
  });

/**
 * Strict query boolean parser fixing Zod v4 coerce.boolean() where 'false' / '0' coerce to true.
 */
export const booleanQueryParam = z.preprocess((val) => {
  if (val === 'true' || val === '1') return true;
  if (val === 'false' || val === '0') return false;
  return val;
}, z.boolean());
