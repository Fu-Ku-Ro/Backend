import { z } from 'zod';
import { booleanQueryParam } from '../../shared/http/validation';

export const notificationIdParamsSchema = z.strictObject({
  notificationId: z.uuid()
});

export const listNotificationsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  isRead: booleanQueryParam.optional()
});

export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;
