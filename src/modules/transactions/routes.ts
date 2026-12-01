import { Router } from 'express';
import { authenticateJwt, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import {
  requireActiveMemberForWrite,
  requireSpaceMembership,
  SpaceMembershipLoader
} from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { defaultSpaceMembershipLoader } from '../spaces/routes';
import { TransactionsController } from './controller';
import {
  createTransactionBodySchema,
  listTransactionsQuerySchema,
  transactionIdParamsSchema,
  updateTransactionBodySchema
} from './schema';
import { TransactionsService } from './service';

export function createTransactionsRouter(options?: {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: TransactionsService;
}): Router {
  const router = Router();
  const controller = new TransactionsController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listTransactionsQuerySchema }), controller.listTransactions);
  router.get('/:transactionId', validate({ params: transactionIdParamsSchema }), controller.getTransactionById);
  router.post(
    '/',
    requireActiveMemberForWrite,
    validate({ body: createTransactionBodySchema }),
    controller.createTransaction
  );
  router.patch(
    '/:transactionId',
    requireActiveMemberForWrite,
    validate({ params: transactionIdParamsSchema, body: updateTransactionBodySchema }),
    controller.updateTransaction
  );
  router.delete(
    '/:transactionId',
    requireActiveMemberForWrite,
    validate({ params: transactionIdParamsSchema }),
    controller.deleteTransaction
  );

  return router;
}
