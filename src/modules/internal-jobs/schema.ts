import { z } from 'zod';

export const runInternalJobBodySchema = z.strictObject({
  cursorSpaceId: z.uuid().optional(),
  batchSize: z.number().int().min(1).max(20).default(20)
});

export type RunInternalJobBody = z.infer<typeof runInternalJobBodySchema>;
