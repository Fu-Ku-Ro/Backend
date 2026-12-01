import { Router } from 'express';
import { CronSecretProvider, requireCronSecret } from '../../shared/middlewares/requireCronSecret';
import { validate } from '../../shared/middlewares/validate';
import { InternalJobsController } from './controller';
import { runInternalJobBodySchema } from './schema';
import { InternalJobsService } from './service';

export function createInternalJobsRouter(options?: {
  cronSecretProvider?: CronSecretProvider;
  service?: InternalJobsService;
}): Router {
  const router = Router();
  const controller = new InternalJobsController(options?.service);

  router.use(requireCronSecret(options?.cronSecretProvider));

  router.post('/month-end-reset', validate({ body: runInternalJobBodySchema }), controller.runMonthEndReset);
  router.post('/daily-wib', validate({ body: runInternalJobBodySchema }), controller.runDailyWib);

  return router;
}
