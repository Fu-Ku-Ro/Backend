import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { requireEnvVar } from '../../config/env';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';

export type CronSecretProvider = () => string;

function defaultSecretProvider(): string {
  return requireEnvVar('CRON_SECRET');
}

/**
 * Protects /api/internal/jobs/* endpoints using constant-time X-Cron-Secret comparison.
 */
export function requireCronSecret(secretProvider: CronSecretProvider = defaultSecretProvider) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const provided = req.header('x-cron-secret');
    if (!provided) {
      next(new AppError(ErrorCodes.INVALID_CRON_SECRET, 401, 'Missing or invalid cron secret'));
      return;
    }

    const expected = secretProvider();
    const providedBuf = Buffer.from(provided, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');

    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      next(new AppError(ErrorCodes.INVALID_CRON_SECRET, 401, 'Missing or invalid cron secret'));
      return;
    }

    next();
  };
}
