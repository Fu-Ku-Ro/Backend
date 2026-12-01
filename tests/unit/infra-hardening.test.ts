import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app';
import * as firebaseConfig from '../../src/config/firebase';
import { extractOAuthProfile } from '../../src/config/supabaseAuth';
import { AppDb } from '../../src/db';
import { AuthRepository } from '../../src/modules/auth/repository';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { isUniqueViolation } from '../../src/shared/errors/pgErrors';
import { dispatchFcmBestEffort } from '../../src/shared/notifications/dispatcher';

describe('Infrastructure hardening & audit fixes', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves X-Request-Id on malformed JSON, rejects non-ASCII request IDs safely, and maps 413 payload limit', async () => {
    const app = createApp({ isProduction: true });

    const badJson = await request(app)
      .post('/api/v1/me/fcm-tokens')
      .set('X-Request-Id', 'trace-json-123')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(badJson.status).toBe(400);
    expect(badJson.headers['x-request-id']).toBe('trace-json-123');
    expect(badJson.body.error.code).toBe(ErrorCodes.INVALID_JSON);
    expect(badJson.body.error.details.requestId).toBe('trace-json-123');

    const unsafeHeader = await request(app).get('/api/health').set('X-Request-Id', 'bad header/id?x=1');
    expect(unsafeHeader.status).toBe(200);
    expect(unsafeHeader.headers['x-request-id']).not.toContain('bad');

    const tooLarge = await request(app)
      .post('/api/v1/me/fcm-tokens')
      .set('X-Request-Id', 'trace-big-413')
      .send({ token: 'x'.repeat(120 * 1024), deviceType: 'web' });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.headers['x-request-id']).toBe('trace-big-413');
    expect(tooLarge.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
  });

  it('dispatchFcmBestEffort catches synchronous Firebase init errors and respects push preferences', async () => {
    vi.spyOn(firebaseConfig, 'getFirebaseMessaging').mockImplementation(() => {
      throw new Error('Malformed PEM private key');
    });

    await expect(
      dispatchFcmBestEffort({} as AppDb, {
        notificationId: 'n-1',
        recipientUserIds: ['u-1'],
        title: 'Alert',
        message: 'Test',
        eventType: 'BUDGET_WARNING_80'
      })
    ).resolves.toBeUndefined();

    // Verify opted-out push preference skips sendEachForMulticast cleanly
    const sendEachForMulticast = vi.fn();
    vi.spyOn(firebaseConfig, 'getFirebaseMessaging').mockReturnValue({
      sendEachForMulticast
    } as never);

    const db = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          innerJoin: vi.fn(() => ({
            where: vi.fn().mockResolvedValue([
              {
                token: 'tok-opted-out',
                notificationPreferences: { push: false, budgetWarnings: true, debtReminders: true }
              }
            ])
          }))
        }))
      }))
    } as unknown as AppDb;

    await dispatchFcmBestEffort(db, {
      notificationId: 'n-2',
      recipientUserIds: ['u-1'],
      title: 'Alert',
      message: 'Test',
      eventType: 'BUDGET_WARNING_80'
    });
    expect(sendEachForMulticast).not.toHaveBeenCalled();
  });

  it('isUniqueViolation detects both direct 23505 and Drizzle-wrapped cause 23505 errors', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation({ cause: { code: '23505' } })).toBe(true);
    expect(isUniqueViolation({ cause: { code: '22008' } })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });

  it('extractOAuthProfile extracts sanitized Google profile fields and rejects unsafe URLs', () => {
    expect(
      extractOAuthProfile({
        full_name: '  Riyan Google  ',
        avatar_url: 'https://lh3.googleusercontent.com/a/avatar123'
      })
    ).toEqual({
      displayName: 'Riyan Google',
      photoUrl: 'https://lh3.googleusercontent.com/a/avatar123'
    });

    expect(
      extractOAuthProfile({
        name: 'A'.repeat(150),
        picture: 'javascript:alert(1)'
      })
    ).toEqual({
      displayName: 'A'.repeat(120),
      photoUrl: null
    });

    expect(extractOAuthProfile(null)).toEqual({ displayName: null, photoUrl: null });
  });

  it('AuthRepository.upsertUserOnAccess hydrates OAuth profile on insert without overwriting existing users', async () => {
    const repo = new AuthRepository();
    const prefs = { budgetWarnings: true, debtReminders: true, push: true };

    const returning = vi.fn().mockResolvedValue([
      {
        id: 'u-new',
        email: 'oauth@gmail.com',
        displayName: 'Budi OAuth',
        photoUrl: 'https://lh3.googleusercontent.com/a/budi',
        planTier: 'free',
        notificationPreferences: prefs
      }
    ]);
    const onConflictDoUpdate = vi.fn(() => ({ returning }));
    const values = vi.fn(() => ({ onConflictDoUpdate }));

    const insertDb = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue([])
          }))
        }))
      })),
      insert: vi.fn(() => ({ values }))
    } as unknown as AppDb;

    const inserted = await repo.upsertUserOnAccess(insertDb, 'u-new', 'oauth@gmail.com', {
      displayName: 'Budi OAuth',
      photoUrl: 'https://lh3.googleusercontent.com/a/budi'
    });
    expect(values).toHaveBeenCalledWith({
      id: 'u-new',
      email: 'oauth@gmail.com',
      displayName: 'Budi OAuth',
      photoUrl: 'https://lh3.googleusercontent.com/a/budi',
      planTier: 'free'
    });
    expect(inserted.displayName).toBe('Budi OAuth');
    expect(inserted.photoUrl).toBe('https://lh3.googleusercontent.com/a/budi');

    const insertSpy = vi.fn();
    const existingDb = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn().mockResolvedValue([
              {
                id: 'u-old',
                email: 'oauth@gmail.com',
                displayName: 'Custom User Name',
                photoUrl: null,
                planTier: 'pro',
                notificationPreferences: prefs
              }
            ])
          }))
        }))
      })),
      insert: insertSpy
    } as unknown as AppDb;

    const existing = await repo.upsertUserOnAccess(existingDb, 'u-old', 'oauth@gmail.com', {
      displayName: 'Google Name',
      photoUrl: 'https://lh3.googleusercontent.com/a/google'
    });
    expect(insertSpy).not.toHaveBeenCalled();
    expect(existing.displayName).toBe('Custom User Name');
    expect(existing.photoUrl).toBeNull();
  });
});
