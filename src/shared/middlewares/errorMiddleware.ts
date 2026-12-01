import { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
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
      sendError(res, 400, ErrorCodes.INVALID_JSON, 'Malformed JSON request body', { requestId });
      return;
    }

    if (isPayloadTooLargeError(err)) {
      sendError(res, 413, ErrorCodes.VALIDATION_ERROR, 'Request payload exceeds 100kb limit', { requestId });
      return;
    }

    if (err instanceof AppError) {
      const details = err.details ? { requestId, ...err.details } : { requestId };
      sendError(res, err.statusCode, err.code, err.message, details);
      return;
    }

    logger.error(
      {
        requestId,
        method: req.method,
        path: req.originalUrl,
        err: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : err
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
