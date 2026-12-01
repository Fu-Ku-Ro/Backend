import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

const SCALE = 8;
const SCALE_FACTOR = 100_000_000n;
const DECIMAL_RE = /^(\d+)(?:\.(\d{1,8}))?$/;

/**
 * Parses a non-negative decimal string with up to 8 fractional digits into scaled BigInt.
 */
export function parseDecimal8(input: string): bigint {
  const trimmed = input.trim();
  const match = DECIMAL_RE.exec(trimmed);
  if (!match) {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      400,
      'Invalid decimal quantity (expected non-negative number with up to 8 decimal places)'
    );
  }

  const wholePart = BigInt(match[1]);
  const fracPart = BigInt((match[2] ?? '').padEnd(SCALE, '0'));
  return wholePart * SCALE_FACTOR + fracPart;
}

/**
 * Formats a non-negative 10^8-scaled BigInt into a canonical 8-decimal string.
 */
export function formatDecimal8(scaled: bigint): string {
  if (scaled < 0n) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, 400, 'Decimal quantity cannot be negative');
  }
  const whole = scaled / SCALE_FACTOR;
  const frac = (scaled % SCALE_FACTOR).toString().padStart(SCALE, '0');
  return `${whole.toString()}.${frac}`;
}

/**
 * Adds two exact 8-decimal quantity strings.
 */
export function addDecimal8(a: string, b: string): string {
  return formatDecimal8(parseDecimal8(a) + parseDecimal8(b));
}
