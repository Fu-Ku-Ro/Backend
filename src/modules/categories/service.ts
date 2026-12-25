import { getDb } from '../../config/db';
import { AppDb } from '../../db';
import { SpaceGuardExecutor, SpaceGuardRepository } from '../../shared/domain/spaceGuards';
import { AppError } from '../../shared/errors/appError';
import { ErrorCodes } from '../../shared/errors/errorCodes';
import { isUniqueViolation } from '../../shared/errors/pgErrors';
import { toWibYearMonth } from '../../shared/time/wib';
import { AuthUser, SpaceContext } from '../../shared/types/express';
import { CategoriesRepository } from './repository';
import { CreateCategoryBody, ListCategoriesQuery, UpdateCategoryBody } from './schema';

export class CategoriesService {
  constructor(
    private readonly repo: CategoriesRepository = new CategoriesRepository(),
    private readonly dbProvider: () => Promise<AppDb> = getDb,
    private readonly spaceGuard: SpaceGuardExecutor = new SpaceGuardRepository()
  ) {}

  async listCategories(space: SpaceContext, query: ListCategoriesQuery) {
    const db = await this.dbProvider();
    const rows = await this.repo.listBySpace(db, space.spaceId, {
      type: query.type,
      includeArchived: query.includeArchived
    });

    return rows.map((row) => ({
      id: row.id,
      parentCategoryId: row.parentCategoryId,
      name: row.name,
      type: row.type,
      icon: row.icon,
      color: row.color,
      isSystem: row.isSystem,
      status: row.status
    }));
  }

  async createCategory(space: SpaceContext, actor: AuthUser, body: CreateCategoryBody) {
    const db = await this.dbProvider();

    try {
      const created = await db.transaction(async (tx) => {
        await this.repo.lockSpaceRow(tx, space.spaceId);
        await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
          requireOwner: true,
          requireActive: true
        });

        if (body.parentCategoryId) {
          const parent = await this.repo.findByIdInSpace(tx, space.spaceId, body.parentCategoryId);
          if (!parent) {
            throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Parent category not found');
          }
          if (parent.type !== body.type) {
            throw new AppError(
              ErrorCodes.CATEGORY_TYPE_MISMATCH,
              400,
              'Subcategory type must match parent category type'
            );
          }
          if (parent.status === 'archived') {
            throw new AppError(
              ErrorCodes.CATEGORY_ARCHIVED,
              422,
              'Cannot create subcategory under an archived parent category'
            );
          }
          if (parent.isSystem || parent.parentCategoryId !== null) {
            throw new AppError(
              ErrorCodes.VALIDATION_ERROR,
              400,
              'Subcategories can only nest 1 level under a custom parent category'
            );
          }
        }

        return this.repo.create(tx, {
          spaceId: space.spaceId,
          parentCategoryId: body.parentCategoryId ?? null,
          name: body.name,
          type: body.type,
          icon: body.icon,
          color: body.color
        });
      });

      return {
        id: created.id,
        parentCategoryId: created.parentCategoryId,
        name: created.name,
        type: created.type,
        icon: created.icon,
        color: created.color,
        isSystem: created.isSystem,
        status: created.status
      };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.DUPLICATE_RESOURCE, 409, 'An active category with this name already exists');
      }
      throw err;
    }
  }

  async updateCategory(space: SpaceContext, actor: AuthUser, categoryId: string, body: UpdateCategoryBody) {
    const db = await this.dbProvider();

    try {
      const updated = await db.transaction(async (tx) => {
        await this.repo.lockSpaceRow(tx, space.spaceId);
        await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
          requireOwner: true,
          requireActive: true
        });
        const existing = await this.repo.findByIdInSpace(tx, space.spaceId, categoryId);
        if (!existing) {
          throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
        }
        if (existing.isSystem) {
          throw new AppError(
            ErrorCodes.SYSTEM_CATEGORY_PROTECTED,
            422,
            'System category "Dana Sisa" cannot be modified'
          );
        }
        if (existing.status === 'archived') {
          throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Archived category cannot be modified');
        }

        return this.repo.update(tx, space.spaceId, categoryId, body);
      });

      return {
        id: updated.id,
        parentCategoryId: updated.parentCategoryId,
        name: updated.name,
        type: updated.type,
        icon: updated.icon,
        color: updated.color,
        isSystem: updated.isSystem,
        status: updated.status
      };
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(ErrorCodes.DUPLICATE_RESOURCE, 409, 'An active category with this name already exists');
      }
      throw err;
    }
  }

  async archiveCategory(space: SpaceContext, actor: AuthUser, categoryId: string) {
    const db = await this.dbProvider();
    const currentYearMonth = toWibYearMonth();

    await db.transaction(async (tx) => {
      await this.repo.lockSpaceRow(tx, space.spaceId);
      await this.spaceGuard.verifyLiveSpaceAccess(tx, space.spaceId, actor.id, {
        requireOwner: true,
        requireActive: true
      });
      const existing = await this.repo.findByIdInSpace(tx, space.spaceId, categoryId);
      if (!existing) {
        throw new AppError(ErrorCodes.RESOURCE_NOT_FOUND, 404, 'Category not found');
      }
      if (existing.isSystem) {
        throw new AppError(ErrorCodes.SYSTEM_CATEGORY_PROTECTED, 422, 'System category "Dana Sisa" cannot be archived');
      }
      if (existing.status === 'archived') {
        throw new AppError(ErrorCodes.CATEGORY_ARCHIVED, 422, 'Category is already archived');
      }

      if (await this.repo.hasActiveChildren(tx, space.spaceId, categoryId)) {
        throw new AppError(
          ErrorCodes.ARCHIVE_PRECONDITION_FAILED,
          422,
          'Archive all active subcategories before archiving this parent category'
        );
      }

      if (await this.repo.hasPositiveMonthBudget(tx, space.spaceId, categoryId, currentYearMonth)) {
        throw new AppError(
          ErrorCodes.ARCHIVE_PRECONDITION_FAILED,
          422,
          'Cannot archive a category with positive remaining budget in the current month'
        );
      }

      if (await this.repo.isReferencedByActiveOrScheduledRule(tx, space.spaceId, categoryId)) {
        throw new AppError(
          ErrorCodes.ARCHIVE_PRECONDITION_FAILED,
          422,
          'Cannot archive a category referenced by an active or scheduled Budgeting Rule'
        );
      }

      if (await this.repo.isReferencedByActiveRecurring(tx, space.spaceId, categoryId)) {
        throw new AppError(
          ErrorCodes.ARCHIVE_PRECONDITION_FAILED,
          422,
          'Cannot archive a category referenced by an active Recurring Schedule'
        );
      }

      await this.repo.archive(tx, space.spaceId, categoryId);
      await this.repo.deletePermissionsForCategory(tx, space.spaceId, categoryId);
    });

    return { id: categoryId, status: 'archived' as const };
  }
}
