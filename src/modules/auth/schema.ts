import { z } from 'zod';

export const updateMeBodySchema = z
  .strictObject({
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    photoUrl: z.url().nullable().optional(),
    notificationPreferences: z
      .strictObject({
        budgetWarnings: z.boolean().optional(),
        debtReminders: z.boolean().optional(),
        push: z.boolean().optional()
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
  keyId: z.uuid()
});

export type UpdateMeBody = z.infer<typeof updateMeBodySchema>;
export type RegisterFcmTokenBody = z.infer<typeof registerFcmTokenBodySchema>;
export type DeleteFcmTokenBody = z.infer<typeof deleteFcmTokenBodySchema>;
export type CreateApiKeyBody = z.infer<typeof createApiKeyBodySchema>;
