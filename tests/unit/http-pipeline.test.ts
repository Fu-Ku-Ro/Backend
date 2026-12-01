import { Router } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app';
import { AppError } from '../../src/shared/errors/appError';
import { ErrorCodes } from '../../src/shared/errors/errorCodes';
import { sendSuccess } from '../../src/shared/http/response';
import { authenticateJwt } from '../../src/shared/middlewares/authMiddleware';
import { requireCronSecret } from '../../src/shared/middlewares/requireCronSecret';
import {
  requireActiveMemberForWrite,
  requireOwner,
  requireSpaceMembership
} from '../../src/shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../src/shared/middlewares/validate';

describe('Express HTTP pipeline, unified envelope, and security middlewares', () => {
  it('returns health check envelope and echoes X-Request-Id', async () => {
    const app = createApp();
    const res = await request(app).get('/api/health').set('X-Request-Id', 'req-test-123');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe('req-test-123');
    expect(res.body).toEqual({
      success: true,
      data: {
        status: 'ok',
        timezone: 'Asia/Jakarta',
        timestamp: expect.any(String)
      }
    });
  });

  it('returns 404 RESOURCE_NOT_FOUND for unknown routes and 400 INVALID_JSON for malformed JSON', async () => {
    const app = createApp();

    const notFound = await request(app).get('/api/v1/does-not-exist');
    expect(notFound.status).toBe(404);
    expect(notFound.body).toEqual({
      success: false,
      error: {
        code: ErrorCodes.RESOURCE_NOT_FOUND,
        message: expect.any(String),
        details: { requestId: expect.any(String) }
      }
    });

    const badJson = await request(app)
      .post('/api/v1/test-json')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(badJson.status).toBe(400);
    expect(badJson.body.success).toBe(false);
    expect(badJson.body.error.code).toBe(ErrorCodes.INVALID_JSON);
  });

  it('validates strict Zod schemas and masks unexpected 500 errors in production', async () => {
    const router = Router();
    const bodySchema = z.strictObject({ amount: z.number().int().positive() });

    router.post('/validated', validate({ body: bodySchema }), (req, res) => {
      sendSuccess(res, { amount: req.body.amount });
    });

    router.get('/crash', () => {
      throw new Error('RAW_SQL_PASSWORD_LEAK');
    });

    router.get('/domain-fail', () => {
      throw new AppError(ErrorCodes.INSUFFICIENT_WALLET_BALANCE, 422, 'Insufficient funds');
    });

    const app = createApp({ extraRoutes: [{ path: '/api/v1/test', router }], isProduction: true });

    const invalid = await request(app).post('/api/v1/test/validated').send({ amount: -5, extra: true });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe(ErrorCodes.VALIDATION_ERROR);
    expect(Array.isArray(invalid.body.error.details.fields)).toBe(true);

    const crash = await request(app).get('/api/v1/test/crash');
    expect(crash.status).toBe(500);
    expect(crash.body.error.code).toBe(ErrorCodes.INTERNAL_SERVER_ERROR);
    expect(JSON.stringify(crash.body)).not.toContain('RAW_SQL_PASSWORD_LEAK');

    const domainFail = await request(app).get('/api/v1/test/domain-fail');
    expect(domainFail.status).toBe(422);
    expect(domainFail.body.error.code).toBe(ErrorCodes.INSUFFICIENT_WALLET_BALANCE);
  });

  it('enforces constant-time X-Cron-Secret on internal job endpoints', async () => {
    const router = Router();
    router.post(
      '/ping',
      requireCronSecret(() => 'super-secret-cron'),
      (_req, res) => {
        sendSuccess(res, { ok: true });
      }
    );

    const app = createApp({ extraRoutes: [{ path: '/api/internal/test', router }] });

    const missing = await request(app).post('/api/internal/test/ping');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe(ErrorCodes.INVALID_CRON_SECRET);

    const wrong = await request(app).post('/api/internal/test/ping').set('X-Cron-Secret', 'wrong');
    expect(wrong.status).toBe(401);

    const valid = await request(app).post('/api/internal/test/ping').set('X-Cron-Secret', 'super-secret-cron');
    expect(valid.status).toBe(200);
    expect(valid.body).toEqual({ success: true, data: { ok: true } });
  });

  it('enforces live membership revocation, suspended read-only writes, and owner-only guards', async () => {
    const memberships = new Map<
      string,
      {
        spaceId: string;
        role: 'owner' | 'member';
        status: 'active' | 'suspended';
        ownerTier: 'free' | 'pro' | 'enterprise';
      }
    >([
      ['user-owner', { spaceId: 'sp-1', role: 'owner', status: 'active', ownerTier: 'pro' }],
      ['user-suspended', { spaceId: 'sp-1', role: 'member', status: 'suspended', ownerTier: 'free' }]
    ]);

    const router = Router();
    router.use(
      authenticateJwt(async (token) => {
        if (token === 'token-owner') return { id: 'user-owner', email: 'owner@example.com' };
        if (token === 'token-suspended') return { id: 'user-suspended', email: 'susp@example.com' };
        if (token === 'token-removed') return { id: 'user-removed', email: 'gone@example.com' };
        return null;
      }),
      requireSpaceMembership(async (userId) => memberships.get(userId) ?? null)
    );

    router.get('/items', (_req, res) => sendSuccess(res, []));
    router.post('/items', requireActiveMemberForWrite, (_req, res) => sendSuccess(res, { ok: true }));
    router.post('/owner-only', requireActiveMemberForWrite, requireOwner, (_req, res) =>
      sendSuccess(res, { ok: true })
    );

    const app = createApp({ extraRoutes: [{ path: '/api/v1/guard-test', router }] });

    const noAuth = await request(app).get('/api/v1/guard-test/items');
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe(ErrorCodes.UNAUTHORIZED);

    const removed = await request(app).get('/api/v1/guard-test/items').set('Authorization', 'Bearer token-removed');
    expect(removed.status).toBe(403);
    expect(removed.body.error.code).toBe(ErrorCodes.SPACE_MEMBERSHIP_REQUIRED);

    const suspendedRead = await request(app)
      .get('/api/v1/guard-test/items')
      .set('Authorization', 'Bearer token-suspended');
    expect(suspendedRead.status).toBe(200);

    const suspendedWrite = await request(app)
      .post('/api/v1/guard-test/items')
      .set('Authorization', 'Bearer token-suspended');
    expect(suspendedWrite.status).toBe(403);
    expect(suspendedWrite.body.error.code).toBe(ErrorCodes.MEMBER_SUSPENDED_READ_ONLY);

    const ownerAllowed = await request(app)
      .post('/api/v1/guard-test/owner-only')
      .set('Authorization', 'Bearer token-owner');
    expect(ownerAllowed.status).toBe(200);
  });
});
