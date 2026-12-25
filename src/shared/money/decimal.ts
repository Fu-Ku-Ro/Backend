import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

const SCALE = 8;
const SCALE_FACTOR = 100_000_000n;
const MAX_SCALED_DECIMAL_24_8 = 10n ** 24n - 1n;
const DECIMAL_RE = /^(\d{1,16})(?:\.(\d{1,8}))?$/;

/**
 * Parses a non-negative decimal string matching PostgreSQL NUMERIC(24, 8) into scaled BigInt.
 */
export function parseDecimal8(input: string): bigint {
  const trimmed = input.trim();
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      400,
      'Invalid decimal quantity (expected non-negative number with up to 16 integer and 8 decimal digits)'
    );
  }

  const wholePart = BigInt(match[1]);
  const fracPart = BigInt((match[2] ?? '').padEnd(SCALE, '0'));
  const scaled = wholePart * SCALE_FACTOR + fracPart;
  if (scaled > MAX_SCALED_DECIMAL_24_8) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Decimal quantity exceeds NUMERIC(24, 8) maximum');
  }
  return scaled;
}

/**
 * Formats a non-negative 10^8-scaled BigInt into a canonical 8-decimal string.
 */
export function formatDecimal8(scaled: bigint): string {
  if (scaled < 0n) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Decimal quantity cannot be negative');
  }
  if (scaled > MAX_SCALED_DECIMAL_24_8) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Decimal quantity exceeds NUMERIC(24, 8) maximum');
  }
  const whole = scaled / SCALE_FACTOR;
  const frac = (scaled % SCALE_FACTOR).toString().padStart(SCALE, '0');
  return `${whole.toString()}.${frac}`;
}

/**
 * Adds two exact 8-decimal quantity strings, rejecting NUMERIC(24, 8) overflow.
 */
export function addDecimal8(a: string, b: string): string {
  const sum = parseDecimal8(a) + parseDecimal8(b);
  if (sum > MAX_SCALED_DECIMAL_24_8) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Resulting decimal quantity exceeds NUMERIC(24, 8) maximum');
  }
  return formatDecimal8(sum);
}
