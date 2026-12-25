import crypto from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { logger } from '../logging/logger';

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Attaches correlation requestId, echoes safe X-Request-Id, and emits structured JSON access logs.
 */
export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const headerId = req.header('x-request-id')?.trim();
  const requestId = headerId && SAFE_REQUEST_ID_RE.test(headerId) ? headerId : crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = Date.now();
  res.on('finish', () => {
    logger.info(
      {
        requestId,
        method: req.method,
        path: req.originalUrl,
        statusCode: res.statusCode,
        durationMs: Date.now() - startedAt,
        userId: req.user?.id,
        spaceId: req.spaceContext?.spaceId,
        errorCode: typeof res.locals.errorCode === 'string' ? res.locals.errorCode : undefined
      },
      'http_request'
    );
  });

  next();
}
