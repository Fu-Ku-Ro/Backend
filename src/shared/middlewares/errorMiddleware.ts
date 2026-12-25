import { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import { getPgConstraintName, getPgErrorCode } from '../errors/pgErrors';
import { sendError } from '../http/response';
import { logger } from '../logging/logger';

interface BodyParserError extends Error {
  status?: number;
  type?: string;
}

function isMalformedJsonError(err: unknown): boolean {
  return (
    err instanceof SyntaxError &&
    ((err as BodyParserError).status === 400 || (err as BodyParserError).type === 'entity.parse.failed')
  );
}

function isPayloadTooLargeError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  const bodyErr = err as BodyParserError;
  return bodyErr.type === 'entity.too.large' || bodyErr.status === 413;
}

/**
 * Creates global Express error middleware returning unified envelopes and masking internals in production.
 */
export function createErrorMiddleware(isProduction: boolean) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId;

    if (isMalformedJsonError(err)) {
      res.locals.errorCode = ErrorCodes.INVALID_JSON;
      sendError(res, 400, ErrorCodes.INVALID_JSON, 'Malformed JSON request body', { requestId });
      return;
    }

    if (isPayloadTooLargeError(err)) {
      res.locals.errorCode = ErrorCodes.VALIDATION_ERROR;
      sendError(res, 413, ErrorCodes.VALIDATION_ERROR, 'Request payload exceeds 100kb limit', { requestId });
      return;
    }

    if (err instanceof AppError) {
      res.locals.errorCode = err.code;
      if (err.statusCode === 429) {
        const rawRetry = err.details?.retryAfterSeconds;
        const retryAfter =
          typeof rawRetry === 'number' && Number.isFinite(rawRetry) && rawRetry > 0 ? Math.ceil(rawRetry) : 60;
        res.setHeader('Retry-After', String(retryAfter));
      }
      const details = err.details ? { requestId, ...err.details } : { requestId };
      sendError(res, err.statusCode, err.code, err.message, details);
      return;
    }

    res.locals.errorCode = ErrorCodes.INTERNAL_SERVER_ERROR;

    const pgCode = getPgErrorCode(err);
    const pgConstraint = getPgConstraintName(err);
    logger.error(
      {
        requestId,
        method: req.method,
        path: req.originalUrl,
        errorCode: ErrorCodes.INTERNAL_SERVER_ERROR,
        err: pgCode
          ? { name: err instanceof Error ? err.name : 'DatabaseError', pgCode, pgConstraint }
          : err instanceof Error
            ? { name: err.name, message: err.message, stack: isProduction ? undefined : err.stack }
            : 'Unknown error'
      },
      'unhandled_error'
    );

    const message = isProduction
      ? 'Internal server error'
      : err instanceof Error
        ? err.message
        : 'Internal server error';

    sendError(res, 500, ErrorCodes.INTERNAL_SERVER_ERROR, message, { requestId });
  };
}
