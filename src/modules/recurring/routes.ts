import { Router } from 'express';
import { authenticateJwt, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import {
  requireActiveMemberForWrite,
  requireOwner,
  requireSpaceMembership,
  SpaceMembershipLoader
} from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { defaultSpaceMembershipLoader } from '../spaces/routes';
import { RecurringController } from './controller';
import {
  createRecurringScheduleBodySchema,
  listRecurringLogsQuerySchema,
  listRecurringSchedulesQuerySchema,
  logIdParamsSchema,
  scheduleIdParamsSchema,
  updateRecurringScheduleBodySchema
} from './schema';
import { RecurringService } from './service';

export function createRecurringRouter(options?: {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: RecurringService;
}): Router {
  const router = Router();
  const controller = new RecurringController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/logs', validate({ query: listRecurringLogsQuerySchema }), controller.listLogs);
  router.post(
    '/logs/:logId/retry',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: logIdParamsSchema }),
    controller.retryLog
  );

  router.get('/', validate({ query: listRecurringSchedulesQuerySchema }), controller.listSchedules);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createRecurringScheduleBodySchema }),
    controller.createSchedule
  );
  router.patch(
    '/:scheduleId',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: scheduleIdParamsSchema, body: updateRecurringScheduleBodySchema }),
    controller.updateSchedule
  );
  router.delete(
    '/:scheduleId',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: scheduleIdParamsSchema }),
    controller.deleteSchedule
  );

  return router;
}
