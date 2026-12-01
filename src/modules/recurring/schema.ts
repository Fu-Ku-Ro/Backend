import { z } from 'zod';
import { wibDateSchema } from '../../shared/http/validation';

export const scheduleIdParamsSchema = z.strictObject({
  scheduleId: z.uuid()
});

export const logIdParamsSchema = z.strictObject({
  logId: z.uuid()
});

export const listRecurringSchedulesQuerySchema = z.strictObject({
  status: z.enum(['active', 'paused']).optional(),
  purpose: z.enum(['rule_income', 'fixed_expense']).optional()
});

export const listRecurringLogsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  scheduleId: z.uuid().optional(),
  status: z.enum(['succeeded', 'failed', 'manually_retried']).optional()
});

export const createRecurringScheduleBodySchema = z.strictObject({
  purpose: z.enum(['rule_income', 'fixed_expense']),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  walletId: z.uuid(),
  categoryId: z.uuid(),
  amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
  startDate: wibDateSchema,
  endDate: wibDateSchema.nullable().optional(),
  note: z.string().max(500).nullable().optional()
});

export const updateRecurringScheduleBodySchema = z
  .strictObject({
    amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
    walletId: z.uuid().optional(),
    categoryId: z.uuid().optional(),
    status: z.enum(['active', 'paused']).optional(),
    dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
    dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
    monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
    endDate: wibDateSchema.nullable().optional(),
    note: z.string().max(500).nullable().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one updatable field must be provided'
  });

export type ListRecurringSchedulesQuery = z.infer<typeof listRecurringSchedulesQuerySchema>;
export type ListRecurringLogsQuery = z.infer<typeof listRecurringLogsQuerySchema>;
export type CreateRecurringScheduleBody = z.infer<typeof createRecurringScheduleBodySchema>;
export type UpdateRecurringScheduleBody = z.infer<typeof updateRecurringScheduleBodySchema>;
