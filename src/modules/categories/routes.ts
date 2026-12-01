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
import { CategoriesController } from './controller';
import {
  categoryIdParamsSchema,
  createCategoryBodySchema,
  listCategoriesQuerySchema,
  updateCategoryBodySchema
} from './schema';
import { CategoriesService } from './service';

export function createCategoriesRouter(options?: {
  tokenVerifier?: TokenVerifier;
  spaceMembershipLoader?: SpaceMembershipLoader;
  service?: CategoriesService;
}): Router {
  const router = Router();
  const controller = new CategoriesController(options?.service);

  router.use(
    authenticateJwt(options?.tokenVerifier),
    requireSpaceMembership(options?.spaceMembershipLoader ?? defaultSpaceMembershipLoader)
  );

  router.get('/', validate({ query: listCategoriesQuerySchema }), controller.listCategories);
  router.post(
    '/',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ body: createCategoryBodySchema }),
    controller.createCategory
  );
  router.patch(
    '/:categoryId',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: categoryIdParamsSchema, body: updateCategoryBodySchema }),
    controller.updateCategory
  );
  router.post(
    '/:categoryId/archive',
    requireActiveMemberForWrite,
    requireOwner,
    validate({ params: categoryIdParamsSchema }),
    controller.archiveCategory
  );

  return router;
}
