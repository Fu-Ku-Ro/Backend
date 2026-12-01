import { Router } from 'express';
import { authenticateJwt, TokenVerifier } from '../../shared/middlewares/authMiddleware';
import { validate } from '../../shared/middlewares/validate';
import { AuthController } from './controller';
import {
  apiKeyParamsSchema,
  createApiKeyBodySchema,
  deleteFcmTokenBodySchema,
  registerFcmTokenBodySchema,
  updateMeBodySchema
} from './schema';
import { AuthService } from './service';

export function createAuthRouter(options?: { tokenVerifier?: TokenVerifier; service?: AuthService }): Router {
  const router = Router();
  const controller = new AuthController(options?.service);

  router.use(authenticateJwt(options?.tokenVerifier));

  router.get('/', controller.getMe);
  router.patch('/', validate({ body: updateMeBodySchema }), controller.updateMe);
  router.post('/fcm-tokens', validate({ body: registerFcmTokenBodySchema }), controller.registerFcmToken);
  router.delete('/fcm-tokens', validate({ body: deleteFcmTokenBodySchema }), controller.unregisterFcmToken);

  router.get('/api-keys', controller.listApiKeys);
  router.post('/api-keys', validate({ body: createApiKeyBodySchema }), controller.createApiKey);
  router.delete('/api-keys/:keyId', validate({ params: apiKeyParamsSchema }), controller.revokeApiKey);

  return router;
}
