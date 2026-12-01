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
import { DebtsController } from './controller';
import {
  createDebtEventBodySchema,
  createDebtPartyBodySchema,
  listDebtEventsQuerySchema,
  listPartyContractsQuerySchema,
  partyIdParamsSchema,
  updateDebtPartyBodySchema
} from './schema';
import { DebtsService } from './service';

export interface DebtsRouterOptions {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: DebtsService;
}

export function createDebtPartiesRouter(options?: DebtsRouterOptions): Router {
  const router = Router();
  const controller = new DebtsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', controller.listParties);
  router.post('/', requireActiveMemberForWrite, validate({ body: createDebtPartyBodySchema }), controller.createParty);
  router.patch(
    '/:partyId',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: partyIdParamsSchema, body: updateDebtPartyBodySchema }),
    controller.updateParty
  );
  router.get(
    '/:partyId/contracts',
    validate({ params: partyIdParamsSchema, query: listPartyContractsQuerySchema }),
    controller.listPartyContracts
  );

  return router;
}

export function createDebtEventsRouter(options?: DebtsRouterOptions): Router {
  const router = Router();
  const controller = new DebtsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listDebtEventsQuerySchema }), controller.listEvents);
  router.post('/', requireActiveMemberForWrite, validate({ body: createDebtEventBodySchema }), controller.createEvent);

  return router;
}
