import { Router } from 'express';
import { authenticateJwt, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import { requireSpaceMembership, SpaceMembershipLoader } from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { defaultSpaceMembershipLoader } from '../spaces/routes';
import { SummariesController } from './controller';
import { summaryYearMonthParamsSchema } from './schema';
import { SummariesService } from './service';

export function createSummariesRouter(options?: {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: SummariesService;
}): Router {
  const router = Router();
  const controller = new SummariesController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/:yearMonth', validate({ params: summaryYearMonthParamsSchema }), controller.getMonthlySummary);
  return router;
}
