import crypto from 'node:crypto';

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Hashes secret credentials (Invite Codes and Personal API Keys) using SHA-256.
 */
export function hashSecret(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

/**
 * Normalizes user-entered Invite Codes before hashing.
 */
export function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase();
}

function randomInviteSegment(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += INVITE_ALPHABET[crypto.randomInt(INVITE_ALPHABET.length)];
  }
  return out;
}

/**
 * Generates a single-use Shared Space Invite Code (`FKR-XXXX-XXXX`).
 */
export function generateInviteCode(): { code: string; codePrefix: string; codeHash: string } {
  const code = `FKR-${randomInviteSegment(4)}-${randomInviteSegment(4)}`;
  return {
    code,
    codePrefix: code.slice(0, 8),
    codeHash: hashSecret(code)
  };
}

/**
 * Generates a revocable Personal API Key (`fkr_live_<48-hex-chars>`) for AI intake.
 */
export function generatePersonalApiKey(): {
  apiKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const apiKey = `fkr_live_${crypto.randomBytes(24).toString('hex')}`;
  return {
    apiKey,
    keyPrefix: apiKey.slice(0, 12),
    keyHash: hashSecret(apiKey)
  };
}
