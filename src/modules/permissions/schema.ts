import { z } from 'zod';

export const membershipPermissionParamsSchema = z.strictObject({
  membershipId: z.uuid()
});

export const replacePermissionsBodySchema = z.strictObject({
  categoryIds: z.array(z.uuid()).max(200)
});

export type ReplacePermissionsBody = z.infer<typeof replacePermissionsBodySchema>;
