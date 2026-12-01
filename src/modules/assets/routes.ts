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
import { AssetsController } from './controller';
import { createAssetTradeBodySchema, listAssetHoldingsQuerySchema, listAssetTradesQuerySchema } from './schema';
import { AssetsService } from './service';

export interface AssetsRouterOptions {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: AssetsService;
}

export function createAssetHoldingsRouter(options?: AssetsRouterOptions): Router {
  const router = Router();
  const controller = new AssetsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listAssetHoldingsQuerySchema }), controller.listHoldings);
  return router;
}

export function createAssetTradesRouter(options?: AssetsRouterOptions): Router {
  const router = Router();
  const controller = new AssetsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listAssetTradesQuerySchema }), controller.listTrades);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createAssetTradeBodySchema }),
    controller.createTrade
  );

  return router;
}
