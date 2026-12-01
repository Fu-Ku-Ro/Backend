import { Response } from 'express';
import { ErrorCode } from '../errors/errorCodes';

export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

/**
 * Builds standard offset pagination metadata per docs/06-api-standards.md.
 */
export function buildPaginationMeta(page: number, limit: number, totalItems: number): PaginationMeta {
  const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / limit);
  return {
    page,
    limit,
    totalItems,
    totalPages,
    hasNextPage: page < totalPages,
    hasPrevPage: page > 1 && totalPages > 0
  };
}

/**
 * Sends a unified success response envelope.
 */
export function sendSuccess<T>(res: Response, data: T, meta?: Record<string, unknown>, statusCode = 200): Response {
  const payload = meta !== undefined ? { success: true, data, meta } : { success: true, data };
  return res.status(statusCode).json(payload);
}

/**
 * Sends a 201 Created unified response envelope.
 */
export function sendCreated<T>(res: Response, data: T, meta?: Record<string, unknown>): Response {
  return sendSuccess(res, data, meta, 201);
}

/**
 * Sends a unified error response envelope.
 */
export function sendError(
  res: Response,
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>
): Response {
  const errorBody = details !== undefined ? { code, message, details } : { code, message };
  return res.status(statusCode).json({
    success: false,
    error: errorBody
  });
}
