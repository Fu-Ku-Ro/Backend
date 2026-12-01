import { z } from 'zod';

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
  membershipId: z.uuid()
});

export const inviteIdParamsSchema = z.strictObject({
  inviteId: z.uuid()
});

export const transferOwnershipBodySchema = z.strictObject({
  targetMembershipId: z.uuid(),
  confirmDowngrade: z.boolean().optional().default(false)
});

export type CreateSpaceBody = z.infer<typeof createSpaceBodySchema>;
export type RenameSpaceBody = z.infer<typeof renameSpaceBodySchema>;
export type JoinSpaceBody = z.infer<typeof joinSpaceBodySchema>;
export type TransferOwnershipBody = z.infer<typeof transferOwnershipBodySchema>;
