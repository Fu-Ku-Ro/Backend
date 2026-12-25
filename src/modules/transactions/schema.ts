import { z } from 'zod';
import { safeIdrAmountSchema, safePageSchema, uuidSchema, wibDateSchema } from '../../shared/http/validation';

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const transactionIdParamsSchema = z.strictObject({
  transactionId: uuidSchema
});

export const listTransactionsQuerySchema = z
  .strictObject({
    page: safePageSchema,
    limit: z.coerce.number().int().min(1).max(100).default(20),
    yearMonth: z.string().regex(YEAR_MONTH_RE, 'yearMonth must be YYYY-MM').optional(),
    fromDate: wibDateSchema.optional(),
    toDate: wibDateSchema.optional(),
    type: z.enum(['income', 'expense']).optional(),
    walletId: uuidSchema.optional(),
    categoryId: uuidSchema.optional(),
    source: z.enum(['manual', 'ocr', 'recurring', 'ai_chat']).optional(),
    createdBy: uuidSchema.optional(),
    sortBy: z.enum(['occurredDate', 'amount', 'createdAt']).default('occurredDate'),
    sortOrder: z.enum(['asc', 'desc']).default('desc')
  })
  .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
    message: 'fromDate cannot be later than toDate',
    path: ['fromDate']
  });

const allocationItemSchema = z.strictObject({
  categoryId: uuidSchema,
  amount: safeIdrAmountSchema
});

export const createTransactionBodySchema = z
  .strictObject({
    type: z.enum(['income', 'expense']),
    walletId: uuidSchema,
    categoryId: uuidSchema,
    amount: safeIdrAmountSchema,
    occurredDate: wibDateSchema,
    note: z.string().max(500).nullable().optional(),
    source: z.enum(['manual', 'ocr']).default('manual'),
    ocrSubmissionKey: z.string().trim().min(8).max(128).nullable().optional(),
    allocations: z.array(allocationItemSchema).min(1).max(50).optional()
  })
  .superRefine((data, ctx) => {
    if (data.source === 'ocr') {
      if (data.type !== 'expense') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['source'],
          message: 'OCR source is only valid for expense transactions'
        });
      }
      if (!data.ocrSubmissionKey || data.ocrSubmissionKey.trim().length < 8) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ocrSubmissionKey'],
          message: 'ocrSubmissionKey is required when source is ocr'
        });
      }
    }

    if (data.type === 'income' && (!data.allocations || data.allocations.length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allocations'],
        message: 'allocations is required for manual income transactions'
      });
    }

    if (data.type === 'expense' && data.allocations !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allocations'],
        message: 'allocations is not allowed on expense transactions'
      });
    }
  });

export const updateTransactionBodySchema = z
  .strictObject({
    walletId: uuidSchema.optional(),
    categoryId: uuidSchema.optional(),
    amount: safeIdrAmountSchema.optional(),
    occurredDate: wibDateSchema.optional(),
    note: z.string().max(500).nullable().optional(),
    allocations: z.array(allocationItemSchema).min(1).max(50).optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one updatable field must be provided'
  });

export type ListTransactionsQuery = z.infer<typeof listTransactionsQuerySchema>;
export type CreateTransactionBody = z.infer<typeof createTransactionBodySchema>;
export type UpdateTransactionBody = z.infer<typeof updateTransactionBodySchema>;
