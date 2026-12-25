import { z } from 'zod';
import { booleanQueryParam, safePageSchema, uuidSchema } from '../../shared/http/validation';

export const notificationIdParamsSchema = z.strictObject({
  notificationId: uuidSchema
});

export const listNotificationsQuerySchema = z.strictObject({
  page: safePageSchema,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  isRead: booleanQueryParam.optional()
});

export const markAllReadBodySchema = z.strictObject({}).optional().default({});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
