import { z } from 'zod';
import { uuidSchema } from '../../shared/http/validation';

export const membershipPermissionParamsSchema = z.strictObject({
  membershipId: uuidSchema
});

export const replacePermissionsBodySchema = z.strictObject({
  categoryIds: z.array(uuidSchema).max(200)
});

export type ReplacePermissionsBody = z.infer<typeof replacePermissionsBodySchema>;
