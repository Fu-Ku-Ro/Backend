import { Router } from 'express';
import { authenticateJwt, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import { requireSpaceMembership, SpaceMembershipLoader } from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { defaultSpaceMembershipLoader } from '../spaces/routes';
import { NotificationsController } from './controller';
import { listNotificationsQuerySchema, markAllReadBodySchema, notificationIdParamsSchema } from './schema';
import { NotificationsService } from './service';

export function createNotificationsRouter(options?: {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: NotificationsService;
}): Router {
  const router = Router();
  const controller = new NotificationsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listNotificationsQuerySchema }), controller.listNotifications);
  router.post('/read-all', validate({ body: markAllReadBodySchema }), controller.markAllRead);
  router.patch('/:notificationId/read', validate({ params: notificationIdParamsSchema }), controller.markRead);

  return router;
}
