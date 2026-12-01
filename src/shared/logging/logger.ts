import pino from 'pino';

/**
 * Structured JSON logger with strict PII and credential redaction per docs/04-concerns-and-nfr.md.
 */
export const logger = pino({
  level: process.env.NODE_ENV === 'test' ? 'silent' : (process.env.LOG_LEVEL ?? 'info'),
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-api-key"]',
      'req.headers["x-cron-secret"]',
      'req.headers.cookie',
      'password',
      'email',
      'token',
      'apiKey',
      'fcmToken',
      'inviteCode',
      '*.authorization',
      '*.password',
      '*.email',
      '*.token',
      '*.apiKey',
      '*.fcmToken',
      '*.inviteCode'
    ],
    censor: '[REDACTED]'
  }
});
