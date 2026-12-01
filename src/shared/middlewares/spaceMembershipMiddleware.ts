import { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/appError';
import { ErrorCodes } from '../errors/errorCodes';
import { SpaceContext } from '../types/express';

export type SpaceMembershipLoader = (userId: string) => Promise<SpaceContext | null>;

/**
 * Resolves live space_memberships state from PostgreSQL for instant revocation and suspension checks.
 */
export function requireSpaceMembership(loader: SpaceMembershipLoader) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        next(new AppError(ErrorCodes.UNAUTHORIZED, 401, 'Authentication token is required'));
        return;
      }

      const membership = await loader(req.user.id);
      if (!membership) {
        next(
          new AppError(ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, 403, 'Active or suspended space membership is required')
        );
        return;
      }

      req.spaceContext = membership;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Blocks write operations for members suspended due to an Owner tier downgrade.
 */
export function requireActiveMemberForWrite(req: Request, _res: Response, next: NextFunction): void {
  if (!req.spaceContext) {
    next(new AppError(ErrorCodes.SPACE_MEMBERSHIP_REQUIRED, 403, 'Active or suspended space membership is required'));
    return;
  }

  if (req.spaceContext.status === 'suspended') {
    next(
      new AppError(
        ErrorCodes.MEMBER_SUSPENDED_READ_ONLY,
        403,
        'Suspended members have read-only access due to Owner tier limits'
      )
    );
    return;
  }

  next();
}

/**
 * Restricts administrative and Owner-only financial operations to the Shared Space Owner.
 */
export function requireOwner(req: Request, _res: Response, next: NextFunction): void {
  if (!req.spaceContext || req.spaceContext.role !== 'owner') {
    next(new AppError(ErrorCodes.OWNER_ROLE_REQUIRED, 403, 'Shared Space Owner role is required'));
    return;
  }

  next();
}
