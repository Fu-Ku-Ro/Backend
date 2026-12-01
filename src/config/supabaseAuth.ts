import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AppError } from '../shared/errors/appError';
import { ErrorCodes } from '../shared/errors/errorCodes';
import { AuthUser } from '../shared/types/express';
import { requireEnvVar } from './env';

const SUPABASE_AUTH_TIMEOUT_MS = 3000;

let authClient: SupabaseClient | null = null;

/**
 * Returns a stateless Supabase client restricted exclusively to Auth JWT verification.
 */
export function getSupabaseAuthClient(): SupabaseClient {
  if (!authClient) {
    authClient = createClient(requireEnvVar('SUPABASE_URL'), requireEnvVar('SUPABASE_ANON_KEY'), {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      },
      global: {
        fetch: (input, init) => {
          const timeoutSignal = AbortSignal.timeout(SUPABASE_AUTH_TIMEOUT_MS);
          const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
          return fetch(input, { ...init, signal });
        }
      }
    });
  }
  return authClient;
}

/**
 * Extracts initial display name and avatar URL from OAuth user_metadata strictly for UI profile hydration
 * (never used for authorization decisions).
 */
export function extractOAuthProfile(metadata: unknown): { displayName: string | null; photoUrl: string | null } {
  if (!metadata || typeof metadata !== 'object') {
    return { displayName: null, photoUrl: null };
  }

  const record = metadata as Record<string, unknown>;
  const rawName =
    typeof record.full_name === 'string' ? record.full_name : typeof record.name === 'string' ? record.name : null;
  const trimmedName = rawName ? rawName.trim() : '';
  const displayName = trimmedName.length > 0 ? trimmedName.slice(0, 120) : null;

  const rawPhoto =
    typeof record.avatar_url === 'string'
      ? record.avatar_url
      : typeof record.picture === 'string'
        ? record.picture
        : null;
  let photoUrl: string | null = null;
  if (rawPhoto) {
    const trimmedPhoto = rawPhoto.trim();
    if (trimmedPhoto.length > 0 && trimmedPhoto.length <= 1000) {
      try {
        const parsed = new URL(trimmedPhoto);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          photoUrl = trimmedPhoto;
        }
      } catch {
        photoUrl = null;
      }
    }
  }

  return { displayName, photoUrl };
}

/**
 * Verifies a Bearer JWT with Supabase Auth and extracts id + email + initial OAuth profile metadata.
 * Throws 503 on upstream Auth network/timeout/5xx outages instead of falsely returning 401.
 */
export async function verifySupabaseToken(token: string): Promise<AuthUser | null> {
  const client = getSupabaseAuthClient();
  let result: Awaited<ReturnType<typeof client.auth.getUser>>;
  try {
    result = await client.auth.getUser(token);
  } catch {
    throw new AppError(ErrorCodes.INTERNAL_SERVER_ERROR, 503, 'Authentication service temporarily unavailable');
  }

  const { data, error } = result;
  if (error) {
    const status = 'status' in error && typeof error.status === 'number' ? error.status : undefined;
    if (status === undefined || status >= 500) {
      throw new AppError(ErrorCodes.INTERNAL_SERVER_ERROR, 503, 'Authentication service temporarily unavailable');
    }
    return null;
  }

  if (!data.user || !data.user.email) {
    return null;
  }

  const { displayName, photoUrl } = extractOAuthProfile(data.user.user_metadata);

  return {
    id: data.user.id,
    email: data.user.email,
    displayName,
    photoUrl
  };
}
