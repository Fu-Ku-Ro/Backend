import { z } from 'zod';
import { isValidWibDateString } from '../time/wib';

/**
 * Canonical lowercase UUID schema so uppercase UUIDs (e.g. iOS Swift UUID().uuidString)
 * match PostgreSQL canonical lowercase values across Maps, Sets, and equality checks.
 */
export const uuidSchema = z.uuid().transform((val) => val.toLowerCase());

/**
 * Bounded positive page number preventing PostgreSQL OFFSET integer overflow (500).
 */
export const safePageSchema = z.coerce.number().int().min(1).max(10_000).default(1);

/**
 * Positive safe-integer IDR amount schema.
 */
export const safeIdrAmountSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

/**
 * Non-negative safe-integer IDR amount schema.
 */
export const safeIdrNonNegativeSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/**
 * HTTP/HTTPS-only URL schema with bounded length to reject javascript:/data: Stored XSS payloads.
 */
export const httpUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'URL must use http or https protocol' }
  );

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
