import { z } from 'zod';
import { uuidSchema } from '../../shared/http/validation';

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const getBudgetsQuerySchema = z.strictObject({
  yearMonth: z.string().regex(YEAR_MONTH_RE, 'yearMonth must be YYYY-MM').optional()
});

export const listBudgetingRulesQuerySchema = z.strictObject({
  status: z.enum(['active', 'scheduled', 'historical', 'canceled']).optional()
});

export const createBudgetingRuleBodySchema = z.strictObject({
  incomeCategoryId: uuidSchema,
  lines: z
    .array(
      z.strictObject({
        expenseCategoryId: uuidSchema,
        percentage: z.number().int().min(1).max(100)
      })
    )
    .min(1)
    .max(50)
});

export type GetBudgetsQuery = z.infer<typeof getBudgetsQuerySchema>;
export type ListBudgetingRulesQuery = z.infer<typeof listBudgetingRulesQuerySchema>;
export type CreateBudgetingRuleBody = z.infer<typeof createBudgetingRuleBodySchema>;
