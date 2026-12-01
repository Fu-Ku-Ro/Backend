import { Router } from 'express';
import { requireActiveMemberForWrite, requireOwner } from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { PermissionsController } from './controller';
import { membershipPermissionParamsSchema, replacePermissionsBodySchema } from './schema';
import { PermissionsService } from './service';

export function createPermissionsRouter(options?: { service?: PermissionsService }): Router {
  const router = Router({ mergeParams: true });
  const controller = new PermissionsController(options?.service);

  router.get('/', validate({ params: membershipPermissionParamsSchema }), controller.getMemberPermissions);
  router.patch(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: membershipPermissionParamsSchema, body: replacePermissionsBodySchema }),
    controller.replaceMemberPermissions
  );

  return router;
}
