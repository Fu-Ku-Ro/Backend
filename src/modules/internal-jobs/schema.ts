import { z } from 'zod';
import { uuidSchema } from '../../shared/http/validation';

export const runInternalJobBodySchema = z.strictObject({
  cursorSpaceId: uuidSchema.nullable().optional(),
  batchSize: z.number().int().min(1).max(20).default(20)
});

export type RunInternalJobBody = z.infer<typeof runInternalJobBodySchema>;
