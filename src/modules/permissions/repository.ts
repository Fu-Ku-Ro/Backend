import { and, eq, inArray, sql } from 'drizzle-orm';
import { categories, DbExecutor, memberCategoryPermissions, spaceMemberships } from '../../db';

export class PermissionsRepository {
  async lockSpaceRow(tx: DbExecutor, spaceId: string): Promise<void> {
    await tx.execute(sql`SELECT id FROM shared_spaces WHERE id = ${spaceId} FOR UPDATE`);
  }
  async findMembershipInSpace(db: DbExecutor, spaceId: string, membershipId: string) {
    const [row] = await db
      .select({
        id: spaceMemberships.id,
        userId: spaceMemberships.userId,
        role: spaceMemberships.role,
        status: spaceMemberships.status
      })
      .from(spaceMemberships)
      .where(
        and(
          eq(spaceMemberships.id, membershipId),
          eq(spaceMemberships.spaceId, spaceId),
          inArray(spaceMemberships.status, ['active', 'suspended'])
        )
      )
      .limit(1);
    return row ?? null;
  }

  async listGrantedCategoryIds(db: DbExecutor, spaceId: string, membershipId: string): Promise<string[]> {
    const rows = await db
      .select({ categoryId: memberCategoryPermissions.categoryId })
      .from(memberCategoryPermissions)
      .innerJoin(categories, eq(memberCategoryPermissions.categoryId, categories.id))
      .where(
        and(
          eq(memberCategoryPermissions.spaceId, spaceId),
          eq(memberCategoryPermissions.membershipId, membershipId),
          eq(categories.status, 'active')
        )
      );
    return rows.map((r) => r.categoryId);
  }

  async findCategoriesByIdsInSpace(db: DbExecutor, spaceId: string, categoryIds: string[]) {
    if (categoryIds.length === 0) {
      return [];
    }
    return db
      .select({
        id: categories.id,
        type: categories.type,
        status: categories.status
      })
      .from(categories)
      .where(and(eq(categories.spaceId, spaceId), inArray(categories.id, categoryIds)));
  }

  async replaceGrants(
    tx: DbExecutor,
    input: { spaceId: string; membershipId: string; categoryIds: string[]; grantedBy: string }
  ): Promise<void> {
    await tx
      .delete(memberCategoryPermissions)
      .where(
        and(
          eq(memberCategoryPermissions.spaceId, input.spaceId),
          eq(memberCategoryPermissions.membershipId, input.membershipId)
        )
      );

    if (input.categoryIds.length > 0) {
      await tx.insert(memberCategoryPermissions).values(
        input.categoryIds.map((categoryId) => ({
          spaceId: input.spaceId,
          membershipId: input.membershipId,
          categoryId,
          grantedBy: input.grantedBy
        }))
      );
    }
  }
}
