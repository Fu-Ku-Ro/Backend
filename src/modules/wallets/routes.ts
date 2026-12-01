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
import { WalletsController } from './controller';
import {
  createAdjustmentBodySchema,
  createTransferBodySchema,
  createWalletBodySchema,
  listWalletOpsQuerySchema,
  listWalletsQuerySchema,
  updateWalletBodySchema,
  walletIdParamsSchema
} from './schema';
import { WalletsService } from './service';

export interface WalletRouterOptions {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: WalletsService;
}

export function createWalletsRouter(options?: WalletRouterOptions): Router {
  const router = Router();
  const controller = new WalletsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listWalletsQuerySchema }), controller.listWallets);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createWalletBodySchema }),
    controller.createWallet
  );
  router.patch(
    '/:walletId',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: walletIdParamsSchema, body: updateWalletBodySchema }),
    controller.updateWallet
  );
  router.post(
    '/:walletId/archive',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: walletIdParamsSchema }),
    controller.archiveWallet
  );

  return router;
}

export function createWalletTransfersRouter(options?: WalletRouterOptions): Router {
  const router = Router();
  const controller = new WalletsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listWalletOpsQuerySchema }), controller.listTransfers);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createTransferBodySchema }),
    controller.createTransfer
  );

  return router;
}

export function createWalletAdjustmentsRouter(options?: WalletRouterOptions): Router {
  const router = Router();
  const controller = new WalletsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listWalletOpsQuerySchema }), controller.listAdjustments);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createAdjustmentBodySchema }),
    controller.createAdjustment
  );

  return router;
}
