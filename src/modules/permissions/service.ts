import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { PermissionsRepository } from './repository';
import { ReplacePermissionsBody } from './schema';

export class PermissionsService {
  constructor(
    private readonly repo: PermissionsRepository = new PermissionsRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async getMemberPermissions(
    space: SpaceContext,
    actor: AuthUser,
    membershipId: string
  ): Promise<{ membershipId: string; categoryIds: string[] }> {
    const db = await this.dbProvider();
    const target = await this.repo.findMembershipInSpace(db, space.spaceId, membershipId);
    if (!target) {
      throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Member not found');
    }

    if (space.role !== 'owner' && target.userId !== actor.id) {
      throw new AppError(ErrorCodes.FORBIDDEN, 403, 'Not allowed to inspect another member permissions');
    }

    const categoryIds = await this.repo.listGrantedCategoryIds(db, space.spaceId, membershipId);
    return { membershipId, categoryIds };
  }

  async replaceMemberPermissions(
    space: SpaceContext,
    actor: AuthUser,
    membershipId: string,
    body: ReplacePermissionsBody
  ): Promise<{ membershipId: string; categoryIds: string[] }> {
    const db = await this.dbProvider();
    const uniqueCategoryIds = [...new Set(body.categoryIds)];

    await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const target = await this.repo.findMembershipInSpace(tx, space.spaceId, membershipId);
      if (!target) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Member not found');
      }
      if (target.role === 'owner') {
        throw new AppError(ErrorCodes.FORBIDDEN, 403, 'Owner already holds full category permissions');
      }

      if (uniqueCategoryIds.length > 0) {
        const found = await this.repo.findCategoriesByIdsInSpace(tx, space.spaceId, uniqueCategoryIds);
        if (found.length !== uniqueCategoryIds.length) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'One or more categories not found');
        }
        for (const cat of found) {
          if (cat.type !== 'expense') {
            throw new AppError(
              ErrorCodes.CATEGORY_TYPE_MISMATCH,
              400,
              'Permissions can only be granted for Expense categories'
            );
          }
          if (cat.status === 'archived') {
            throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Cannot grant permission for an archived category');
          }
        }
      }

      await this.repo.replaceGrants(tx, {
        spaceId: space.spaceId,
        membershipId,
        categoryIds: uniqueCategoryIds,
        grantedBy: actor.id
      });
    });

    return { membershipId, categoryIds: uniqueCategoryIds };
  }
}
