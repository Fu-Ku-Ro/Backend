interface PostgresErrorLike {
  code?: string;
  constraint?: string;
}

/**
 * Extracts PostgreSQL SQLSTATE error code when present on driver or wrapped errors.
 */
export function getPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const pgErr = error as PostgresErrorLike;
  if (typeof pgErr.code === 'string') {
    return pgErr.code;
  }
  if ('cause' in error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause && typeof cause === 'object' && typeof (cause as PostgresErrorLike).code === 'string') {
      return (cause as PostgresErrorLike).code;
    }
  }
  return undefined;
}

/**
 * Returns true if the error represents a PostgreSQL unique violation (23505).
 */
export function isUniqueViolation(error: unknown): boolean {
  return getPgErrorCode(error) === '23505';
}

/**
 * Extracts PostgreSQL constraint name when present on driver or Drizzle-wrapped errors.
 */
export function getPgConstraintName(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const pgErr = error as PostgresErrorLike;
  if (typeof pgErr.constraint === 'string') {
    return pgErr.constraint;
  }
  if ('cause' in error) {
    const cause = (error as { cause?: unknown }).cause;
    if (cause && typeof cause === 'object' && typeof (cause as PostgresErrorLike).constraint === 'string') {
      return (cause as PostgresErrorLike).constraint;
    }
  }
  return undefined;
}

/**
 * Returns true if the error is a PostgreSQL unique violation (23505) on the given constraint/index name.
 */
export function isUniqueViolationOn(error: unknown, constraintName: string): boolean {
  return isUniqueViolation(error) && getPgConstraintName(error) === constraintName;
}
