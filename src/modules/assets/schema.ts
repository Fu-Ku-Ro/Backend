import { z } from 'zod';
import {
  booleanQueryParam,
  safeIdrAmountSchema,
  safeIdrNonNegativeSchema,
  safePageSchema,
  uuidSchema,
  wibDateSchema
} from '../../shared/http/validation';

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DECIMAL_RE = /^\d{1,16}(?:\.\d{1,8})?$/;

const ASSET_TYPES = ['stock', 'crypto', 'gold', 'sbn', 'rdpu', 'bond'] as const;

export const listAssetHoldingsQuerySchema = z.strictObject({
  rdnWalletId: uuidSchema.optional(),
  assetType: z.enum(ASSET_TYPES).optional(),
  includeZero: booleanQueryParam.default(false)
});

export const listAssetTradesQuerySchema = z.strictObject({
  page: safePageSchema,
  limit: z.coerce.number().int().min(1).max(100).default(20),
  holdingId: uuidSchema.optional(),
  rdnWalletId: uuidSchema.optional(),
  side: z.enum(['buy', 'sell']).optional(),
  yearMonth: z.string().regex(YEAR_MONTH_RE, 'yearMonth must be YYYY-MM').optional()
});

const buyTradeSchema = z.strictObject({
  side: z.literal('buy'),
  rdnWalletId: uuidSchema,
  expenseCategoryId: uuidSchema,
  assetType: z.enum(ASSET_TYPES),
  symbol: z.string().trim().min(1).max(50),
  name: z.string().trim().min(1).max(120),
  quantity: z
    .string()
    .trim()
    .regex(DECIMAL_RE, 'quantity must be a non-negative decimal (max 16 integer, 8 fractional digits)'),
  totalAmount: safeIdrAmountSchema,
  occurredDate: wibDateSchema,
  note: z.string().max(500).nullable().optional()
});

const sellTradeSchema = z.strictObject({
  side: z.literal('sell'),
  holdingId: uuidSchema,
  quantity: z
    .string()
    .trim()
    .regex(DECIMAL_RE, 'quantity must be a non-negative decimal (max 16 integer, 8 fractional digits)'),
  totalAmount: safeIdrNonNegativeSchema,
  occurredDate: wibDateSchema,
  note: z.string().max(500).nullable().optional()
});

export const createAssetTradeBodySchema = z.discriminatedUnion('side', [buyTradeSchema, sellTradeSchema]);

export type ListAssetHoldingsQuery = z.infer<typeof listAssetHoldingsQuerySchema>;
export type ListAssetTradesQuery = z.infer<typeof listAssetTradesQuerySchema>;
export type CreateAssetTradeBody = z.infer<typeof createAssetTradeBodySchema>;
