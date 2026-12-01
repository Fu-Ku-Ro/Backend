import { Router } from 'express';
import { ApiKeyVerifier, authenticateJwtOrApiKey, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import {
  requireActiveMemberForWrite,
  requireSpaceMembership,
  SpaceMembershipLoader
} from '../../shared/middlewares/spaceMembershipMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { defaultSpaceMembershipLoader } from '../spaces/routes';
import { AiIntakeController } from './controller';
import { aiIngestBodySchema } from './schema';
import { AiIntakeService } from './service';

export function createAiIntakeRouter(options?: {
  tokenVerifier?: TokenVerifier;
  apiKeyVerifier?: ApiKeyVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: AiIntakeService;
}): Router {
  const router = Router();
  const controller = new AiIntakeController(options?.service);

  router.post(
    '/ingest',
    authenticateJwtOrApiKey({
      tokenVerifier: options?.tokenVerifier,
      apiKeyVerifier: options?.apiKeyVerifier
    }),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader),
    requireActiveMemberForWrite,
    validate({ body: aiIngestBodySchema }),
    controller.ingest
  );

  return router;
}
