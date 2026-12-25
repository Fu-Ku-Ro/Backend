import { z } from 'zod';
import { booleanQueryParam, uuidSchema } from '../../shared/http/validation';

export const listCategoriesQuerySchema = z.strictObject({
  type: z.enum(['income', 'expense']).optional(),
  includeArchived: booleanQueryParam.optional().default(false)
});

export const categoryIdParamsSchema = z.strictObject({
  categoryId: uuidSchema
});

export const createCategoryBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  type: z.enum(['income', 'expense']),
  parentCategoryId: uuidSchema.nullable().optional().default(null),
  icon: z.string().trim().min(1).max(50).optional().default('tag'),
  color: z.string().trim().min(1).max(32).optional().default('#64748B')
});

export const updateCategoryBodySchema = z
  .strictObject({
    name: z.string().trim().min(1).max(100).optional(),
    icon: z.string().trim().min(1).max(50).optional(),
    color: z.string().trim().min(1).max(32).optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided'
  });

export type ListCategoriesQuery = z.infer<typeof listCategoriesQuerySchema>;
export type CreateCategoryBody = z.infer<typeof createCategoryBodySchema>;
export type UpdateCategoryBody = z.infer<typeof updateCategoryBodySchema>;
