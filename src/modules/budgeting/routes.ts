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
import { BudgetingController } from './controller';
import { createBudgetingRuleBodySchema, getBudgetsQuerySchema, listBudgetingRulesQuerySchema } from './schema';
import { BudgetingService } from './service';

export interface BudgetingRouterOptions {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: BudgetingService;
}

export function createBudgetsRouter(options?: BudgetingRouterOptions): Router {
  const router = Router();
  const controller = new BudgetingController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: getBudgetsQuerySchema }), controller.getBudgets);
  return router;
}

export function createBudgetingRulesRouter(options?: BudgetingRouterOptions): Router {
  const router = Router();
  const controller = new BudgetingController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listBudgetingRulesQuerySchema }), controller.listRules);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createBudgetingRuleBodySchema }),
    controller.createOrScheduleRule
  );
  router.delete('/scheduled', requireActiveMemberForWrite, requireOwner, controller.cancelScheduledRule);

  return router;
}
