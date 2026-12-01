import { z } from 'zod';

const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const aiIngestBodySchema = z
  .strictObject({
    text: z.string().trim().min(3).max(1000),
    sourceChannel: z.enum(['telegram', 'web', 'android', 'ios', 'external']),
    mode: z.enum(['preview', 'commit']),
    idempotencyKey: z.string().trim().min(8).max(128).nullable().optional(),
    occurredDate: z.string().regex(DATE_RE, 'occurredDate must be YYYY-MM-DD').optional()
  })
  .superRefine((data, ctx) => {
    if (data.mode === 'commit' && (!data.idempotencyKey || data.idempotencyKey.trim().length < 8)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['idempotencyKey'],
        message: 'idempotencyKey (8..128 chars) is required when mode is commit'
      });
    }
  });

export type AiIngestBody = z.infer<typeof aiIngestBodySchema>;
