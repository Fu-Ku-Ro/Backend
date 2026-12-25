import { z } from 'zod';
import { safeIdrAmountSchema, safePageSchema, uuidSchema, wibDateSchema } from '../../shared/http/validation';

export const scheduleIdParamsSchema = z.strictObject({
  scheduleId: uuidSchema
});

export const logIdParamsSchema = z.strictObject({
  logId: uuidSchema
});

export const listRecurringSchedulesQuerySchema = z.strictObject({
  status: z.enum(['active', 'paused']).optional(),
  purpose: z.enum(['rule_income', 'fixed_expense']).optional()
});

export const listRecurringLogsQuerySchema = z.strictObject({
  page: safePageSchema,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  scheduleId: uuidSchema.optional(),
  status: z.enum(['succeeded', 'failed', 'manually_retried']).optional()
});

export const createRecurringScheduleBodySchema = z.strictObject({
  purpose: z.enum(['rule_income', 'fixed_expense']),
  frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  walletId: uuidSchema,
  categoryId: uuidSchema,
  amount: safeIdrAmountSchema,
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).nullable().optional(),
  monthOfYear: z.number().int().min(1).max(12).nullable().optional(),
  startDate: wibDateSchema,
  endDate: wibDateSchema.nullable().optional(),
  note: z.string().max(500).nullable().optional()
});

export const updateRecurringScheduleBodySchema = z
  .strictObject({
    amount: safeIdrAmountSchema.optional(),
    walletId: uuidSchema.optional(),
    categoryId: uuidSchema.optional(),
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
