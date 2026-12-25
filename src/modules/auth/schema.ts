import { z } from 'zod';
import { httpUrlSchema, uuidSchema } from '../../shared/http/validation';

export const updateMeBodySchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    photoUrl: httpUrlSchema.nullable().optional(),
    notificationPreferences: z
      .strictObject({
        budgetWarnings: z.boolean().optional(),
        debtReminders: z.boolean().optional(),
        push: z.boolean().optional()
      })
      .refine((prefs) => Object.keys(prefs).length > 0, {
        message: 'At least one notification preference must be provided'
      })
      .optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided'
  });

export const registerFcmTokenBodySchema = z.strictObject({
  token: z.string().trim().min(10).max(512),
  deviceType: z.enum(['android', 'ios', 'web'])
});

export const deleteFcmTokenBodySchema = z.strictObject({
  token: z.string().trim().min(10).max(512)
});

export const createApiKeyBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(80)
});

export const apiKeyParamsSchema = z.strictObject({
  keyId: uuidSchema
});

export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;
export type RegisterFcmTokenBody = z.infer<typeof registerFcmTokenBodySchema>;
export type DeleteFcmTokenBody = z.infer<typeof deleteFcmTokenBodySchema>;
export type CreateApiKeyBody = z.infer<typeof createApiKeyBodySchema>;
