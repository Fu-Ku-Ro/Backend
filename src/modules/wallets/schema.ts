import { z } from 'zod';
import {
  booleanQueryParam,
  safeIdrAmountSchema,
  safeIdrNonNegativeSchema,
  safePageSchema,
  uuidSchema,
  wibDateSchema
} from '../../shared/http/validation';

export const listWalletsQuerySchema = z.strictObject({
  includeArchived: booleanQueryParam.optional().default(false)
});

export const walletIdParamsSchema = z.strictObject({
  walletId: uuidSchema
});

export const createWalletBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  type: z.enum(['cash', 'bank', 'ewallet', 'rdn']),
  description: z.string().trim().max(500).nullable().optional().default(null)
});

export const updateWalletBodySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(500).nullable().optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided'
  });

export const listWalletOpsQuerySchema = z
  .strictObject({
    page: safePageSchema,
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
    walletId: uuidSchema.optional(),
    fromDate: wibDateSchema.optional(),
    toDate: wibDateSchema.optional()
  })
  .refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
    message: 'fromDate cannot be later than toDate',
    path: ['fromDate']
  });

export const createTransferBodySchema = z.strictObject({
  sourceWalletId: uuidSchema,
  destWalletId: uuidSchema,
  amount: safeIdrAmountSchema,
  occurredDate: wibDateSchema,
  rdnConfirmed: z.boolean().optional().default(false),
  note: z.string().trim().max(500).nullable().optional().default(null)
});

export const createAdjustmentBodySchema = z.strictObject({
  walletId: uuidSchema,
  targetBalance: safeIdrNonNegativeSchema,
  occurredDate: wibDateSchema,
  note: z.string().trim().max(500).nullable().optional().default(null)
});

export type ListWalletsQuery = z.infer<typeof listWalletsQuerySchema>;
export type CreateWalletBody = z.infer<typeof createWalletBodySchema>;
export type UpdateWalletBody = z.infer<typeof updateWalletBodySchema>;
export type ListWalletOpsQuery = z.infer<typeof listWalletOpsQuerySchema>;
export type CreateTransferBody = z.infer<typeof createTransferBodySchema>;
export type CreateAdjustmentBody = z.infer<typeof createAdjustmentBodySchema>;
