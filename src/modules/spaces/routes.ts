import { Router } from 'express';
import { getDb } from '../../config/db';
import { authenticateJwt, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import {
  requireActiveMemberForWrite,
  requireOwner,
  requireSpaceMembership,
  SpaceMembershipLoader
} from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { createPermissionsRouter } from '../permissions/routes';
import { PermissionsService } from '../permissions/service';
import { SpacesController } from './controller';
import { loadLiveSpaceContextFromDb } from './repository';
import {
  createSpaceBodySchema,
  inviteIdParamsSchema,
  joinSpaceBodySchema,
  membershipIdParamsSchema,
  renameSpaceBodySchema,
  transferOwnershipBodySchema
} from './schema';
import { SpacesService } from './service';

export async function defaultSpaceMembershipLoader(userId: string) {
  const db = await getDb();
  return loadLiveSpaceContextFromDb(db, userId);
}

export function createSpacesRouter(options?: {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: SpacesService;
  permissionsService?: PermissionsService;
}): Router {
  const router = Router();
  const controller = new SpacesController(options?.service);
  const membershipLoader = options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader;
  const auth = authenticateJwt(options?.tokenVerifier);
  const member = requireSpaceMembership(membershipLoader);

  router.use(auth);

  // No-space routes
  router.post('/', validate({ body: createSpaceBodySchema }), controller.createSpace);
  router.post('/join', validate({ body: joinSpaceBodySchema }), controller.joinSpace);

  // Space-scoped routes
  router.get('/', member, controller.getSpace);
  router.patch(
    '/',
    member,
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: renameSpaceBodySchema }),
    controller.renameSpace
  );
  router.post('/leave', member, controller.leaveSpace);

  router.get('/members', member, controller.listMembers);
  router.delete(
    '/members/:membershipId',
    member,
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: membershipIdParamsSchema }),
    controller.removeMember
  );

  router.use(
    '/members/:membershipId/permissions',
    member,
    createPermissionsRouter({
      service: options?.permissionsService
    })
  );

  router.post(
    '/transfer-ownership',
    member,
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: transferOwnershipBodySchema }),
    controller.transferOwnership
  );

  router.post('/invites', member, requireActiveMemberForWrite, requireOwner, controller.createInvite);
  router.get('/invites', member, requireOwner, controller.listInvites);
  router.delete(
    '/invites/:inviteId',
    member,
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: inviteIdParamsSchema }),
    controller.revokeInvite
  );

  return router;
}
