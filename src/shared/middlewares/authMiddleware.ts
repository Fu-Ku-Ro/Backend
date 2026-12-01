import { and, eq, isNull, sql } from 'drizzle-orm';
import { NextFunction, Request, Response } from 'express';
import { getDb } from '../../config/db';
import { verifySupabaseToken } from '../../config/supabaseAuth';
import { userApiKeys, users } from '../../db';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import { hashSecret } from '../security/tokens';
import { AuthUser } from '../types/express';

export type TokenVerifier = (token: string) => Promise<AuthUser | null>;
export type ApiKeyVerifier = (apiKey: string) => Promise<AuthUser | null>;

const LAST_USED_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Default X-Api-Key verifier against user_api_keys (SHA-256 hash, unrevoked, active user, ai:ingest scope).
 */
export const defaultApiKeyVerifier: ApiKeyVerifier = async (rawApiKey: string): Promise<AuthUser | null> => {
  const keyHash = hashSecret(rawApiKey);
  const db = await getDb();

  const [row] = await db
    .select({
      keyId: userApiKeys.id,
      userId: users.id,
      email: users.email,
      lastUsedAt: userApiKeys.lastUsedAt
    })
    .from(userApiKeys)
    .innerJoin(users, eq(userApiKeys.userId, users.id))
    .where(
      and(
        eq(userApiKeys.keyHash, keyHash),
        isNull(userApiKeys.revokedAt),
        eq(users.isActive, true),
        sql`${userApiKeys.scopes} @> ARRAY['ai:ingest']::text[]`
      )
    )
    .limit(1);

  if (!row) {
    return null;
  }

  const now = new Date();
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_TOUCH_INTERVAL_MS) {
    await db.update(userApiKeys).set({ lastUsedAt: now }).where(eq(userApiKeys.id, row.keyId));
  }

  return {
    id: row.userId,
    email: row.email
  };
};

/**
 * Verifies Bearer Supabase JWT tokens and populates req.user.
 */
export function authenticateJwt(verifier: TokenVerifier = verifySupabaseToken) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.header('authorization');
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        next(new AppError(ErrorCodes.UNAUTHORIZED, 401, 'Authentication token is required'));
        return;
      }

      const token = authHeader.slice('Bearer '.length).trim();
      if (!token) {
        next(new AppError(ErrorCodes.UNAUTHORIZED, 401, 'Authentication token is required'));
        return;
      }

      const user = await verifier(token);
      if (!user) {
        next(new AppError(ErrorCodes.INVALID_TOKEN, 401, 'Invalid or expired authentication token'));
        return;
      }

      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Verifies either Authorization Bearer JWT or X-Api-Key for external AI text-chat intake.
 */
export function authenticateJwtOrApiKey(options?: { tokenVerifier?: TokenVerifier; apiKeyVerifier?: ApiKeyVerifier }) {
  const verifyToken = options?.tokenVerifier ?? verifySupabaseToken;
  const verifyKey = options?.apiKeyVerifier ?? defaultApiKeyVerifier;

  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const authHeader = req.header('authorization');
      if (authHeader !== undefined) {
        if (!authHeader.startsWith('Bearer ')) {
          next(new AppError(ErrorCodes.INVALID_TOKEN, 401, 'Invalid or expired authentication token'));
          return;
        }
        const token = authHeader.slice('Bearer '.length).trim();
        if (!token) {
          next(new AppError(ErrorCodes.INVALID_TOKEN, 401, 'Invalid or expired authentication token'));
          return;
        }
        const user = await verifyToken(token);
        if (!user) {
          next(new AppError(ErrorCodes.INVALID_TOKEN, 401, 'Invalid or expired authentication token'));
          return;
        }
        req.user = user;
        next();
        return;
      }

      const rawApiKey = req.header('x-api-key');
      if (rawApiKey !== undefined) {
        const trimmedKey = rawApiKey.trim();
        if (!trimmedKey) {
          next(new AppError(ErrorCodes.INVALID_API_KEY, 401, 'Invalid or revoked API key'));
          return;
        }
        const user = await verifyKey(trimmedKey);
        if (!user) {
          next(new AppError(ErrorCodes.INVALID_API_KEY, 401, 'Invalid or revoked API key'));
          return;
        }
        req.user = user;
        next();
        return;
      }

      next(new AppError(ErrorCodes.UNAUTHORIZED, 401, 'Bearer token or X-Api-Key is required'));
    } catch (error) {
      next(error);
    }
  };
}
