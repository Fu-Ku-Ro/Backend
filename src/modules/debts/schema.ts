import { z } from 'zod';
import { wibDateSchema } from '../../shared/http/validation';

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const partyIdParamsSchema = z.strictObject({
  partyId: z.uuid()
});

export const createDebtPartyBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(120).nullable().optional(),
  note: z.string().max(500).nullable().optional()
});

export const updateDebtPartyBodySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    contact: z.string().trim().max(120).nullable().optional(),
    note: z.string().max(500).nullable().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one updatable field must be provided'
  });

export const listPartyContractsQuerySchema = z.strictObject({
  direction: z.enum(['debt', 'loan']).optional(),
  status: z.enum(['active', 'completed']).optional()
});

export const listDebtEventsQuerySchema = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  partyId: z.uuid().optional(),
  kind: z.enum(['borrow', 'debt_repayment', 'lend', 'loan_repayment']).optional(),
  yearMonth: z.string().regex(YEAR_MONTH_RE, 'yearMonth must be YYYY-MM').optional()
});

export const createDebtEventBodySchema = z.strictObject({
  partyId: z.uuid(),
  kind: z.enum(['borrow', 'debt_repayment', 'lend', 'loan_repayment']),
  walletId: z.uuid(),
  expenseCategoryId: z.uuid(),
  amount: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  occurredDate: wibDateSchema,
  dueDate: wibDateSchema.nullable().optional(),
  note: z.string().max(500).nullable().optional()
});

export type CreateDebtPartyBody = z.infer<typeof createDebtPartyBodySchema>;
export type UpdateDebtPartyBody = z.infer<typeof updateDebtPartyBodySchema>;
export type ListPartyContractsQuery = z.infer<typeof listPartyContractsQuerySchema>;
export type ListDebtEventsQuery = z.infer<typeof listDebtEventsQuerySchema>;
export type CreateDebtEventBody = z.infer<typeof createDebtEventBodySchema>;
