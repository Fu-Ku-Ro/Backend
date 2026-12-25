import { z } from 'zod';
import { uuidSchema } from '../../shared/http/validation';

export const createSpaceBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(120)
});

export const renameSpaceBodySchema = z.strictObject({
  name: z.string().trim().min(1).max(120)
});

export const joinSpaceBodySchema = z.strictObject({
  code: z.string().trim().min(4).max(32)
});

export const membershipIdParamsSchema = z.strictObject({
  membershipId: uuidSchema
});

export const inviteIdParamsSchema = z.strictObject({
  inviteId: uuidSchema
});

export const transferOwnershipBodySchema = z.strictObject({
  targetMembershipId: uuidSchema,
  confirmDowngrade: z.boolean().optional().default(false)
});

export type CreateSpaceBody = z.infer<typeof createSpaceBodySchema>;
export type RenameSpaceBody = z.infer<typeof renameSpaceBodySchema>;
export type JoinSpaceBody = z.infer<typeof joinSpaceBodySchema>;
export type TransferOwnershipBody = z.infer<typeof transferOwnershipBodySchema>;
