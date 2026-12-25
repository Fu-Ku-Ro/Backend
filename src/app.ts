import cors from 'cors';
import express, { Application, Request, Response, Router } from 'express';
import helmet from 'helmet';
import { getEnv } from './config/env';
import { createAiIntakeRouter } from './modules/ai-intake/routes';
import { AiIntakeService } from './modules/ai-intake/service';
import { createAssetHoldingsRouter, createAssetTradesRouter } from './modules/assets/routes';
import { AssetsService } from './modules/assets/service';
import { createAuthRouter } from './modules/auth/routes';
import { AuthService } from './modules/auth/service';
import { createBudgetingRulesRouter, createBudgetsRouter } from './modules/budgeting/routes';
import { BudgetingService } from './modules/budgeting/service';
import { createCategoriesRouter } from './modules/categories/routes';
import { CategoriesService } from './modules/categories/service';
import { createDebtEventsRouter, createDebtPartiesRouter } from './modules/debts/routes';
import { DebtsService } from './modules/debts/service';
import { createInternalJobsRouter } from './modules/internal-jobs/routes';
import { InternalJobsService } from './modules/internal-jobs/service';
import { createNotificationsRouter } from './modules/notifications/routes';
import { NotificationsService } from './modules/notifications/service';
import { PermissionsService } from './modules/permissions/service';
import { createRecurringRouter } from './modules/recurring/routes';
import { RecurringService } from './modules/recurring/service';
import { createSpacesRouter } from './modules/spaces/routes';
import { SpacesService } from './modules/spaces/service';
import { createSummariesRouter } from './modules/summaries/routes';
import { SummariesService } from './modules/summaries/service';
import { createTransactionsRouter } from './modules/transactions/routes';
import { TransactionsService } from './modules/transactions/service';
import {
  createWalletAdjustmentsRouter,
  createWalletsRouter,
  createWalletTransfersRouter
} from './modules/wallets/routes';
import { WalletsService } from './modules/wallets/service';
import { ErrorCodes } from './shared/errors/errorCodes';
import { sendError, sendSuccess } from './shared/http/response';
import { ApiKeyVerifier, TokenVerifier } from './shared/middlewares/authMiddleware';
import { createErrorMiddleware } from './shared/middlewares/errorMiddleware';
import { requestContext } from './shared/middlewares/requestContext';
import { CronSecretProvider } from './shared/middlewares/requireCronSecret';
import { SpaceMembershipLoader } from './shared/middlewares/spaceMembershipMiddleware';

export interface ExtraRouteMount {
  path: string;
  router: Router;
}

export interface ModuleServiceOverrides {
  authService?: AuthService;
  spacesService?: SpacesService;
  permissionsService?: PermissionsService;
  walletsService?: WalletsService;
  categoriesService?: CategoriesService;
  budgetingService?: BudgetingService;
  transactionsService?: TransactionsService;
  recurringService?: RecurringService;
  debtsService?: DebtsService;
  assetsService?: AssetsService;
  summariesService?: SummariesService;
  notificationsService?: NotificationsService;
  aiIntakeService?: AiIntakeService;
  internalJobsService?: InternalJobsService;
}

export interface CreateAppOptions {
  extraRoutes?: ExtraRouteMount[];
  isProduction?: boolean;
  tokenVerifier?: TokenVerifier;
  apiKeyVerifier?: ApiKeyVerifier;
  cronSecretProvider?: CronSecretProvider;
  spaceMembershipLoader?: SpaceMembershipLoader;
  services?: ModuleServiceOverrides;
}

/**
 * Constructs the configured Express 5 application instance.
 */
export function createApp(options: CreateAppOptions = {}): Application {
  const env = getEnv();
  const isProduction = options.isProduction ?? env.NODE_ENV === 'production';

  const app = express();
  app.use(helmet());

  const allowedOrigins = env.CORS_ORIGIN
    ? env.CORS_ORIGIN.split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    : null;

  app.use(
    cors(
      allowedOrigins && allowedOrigins.length > 0
        ? { origin: allowedOrigins, credentials: true }
        : isProduction
          ? { origin: false }
          : undefined
    )
  );

  app.use(requestContext);
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    sendSuccess(res, {
      status: 'ok',
      timezone: 'Asia/Jakarta',
      timestamp: new Date().toISOString()
    });
  });

  app.use(
    '/api/v1/me',
    createAuthRouter({
      tokenVerifier: options.tokenVerifier,
      service: options.services?.authService
    })
  );

  app.use(
    '/api/v1/space',
    createSpacesRouter({
      tokenVerifier: options.tokenVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.spacesService,
      permissionsService: options.services?.permissionsService
    })
  );

  const walletRouterOpts = {
    tokenVerifier: options.tokenVerifier,
    spaceMembershipLoader: options.spaceMembershipLoader,
    service: options.services?.walletsService
  };
  app.use('/api/v1/wallets', createWalletsRouter(walletRouterOpts));
  app.use('/api/v1/wallet-transfers', createWalletTransfersRouter(walletRouterOpts));
  app.use('/api/v1/wallet-balance-adjustments', createWalletAdjustmentsRouter(walletRouterOpts));

  app.use(
    '/api/v1/categories',
    createCategoriesRouter({
      tokenVerifier: options.tokenVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.categoriesService
    })
  );

  const budgetingRouterOpts = {
    tokenVerifier: options.tokenVerifier,
    spaceMembershipLoader: options.spaceMembershipLoader,
    service: options.services?.budgetingService
  };
  app.use('/api/v1/budgets', createBudgetsRouter(budgetingRouterOpts));
  app.use('/api/v1/budgeting-rules', createBudgetingRulesRouter(budgetingRouterOpts));

  app.use(
    '/api/v1/transactions',
    createTransactionsRouter({
      tokenVerifier: options.tokenVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.transactionsService
    })
  );

  app.use(
    '/api/v1/recurring-schedules',
    createRecurringRouter({
      tokenVerifier: options.tokenVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.recurringService
    })
  );

  const debtsRouterOpts = {
    tokenVerifier: options.tokenVerifier,
    spaceMembershipLoader: options.spaceMembershipLoader,
    service: options.services?.debtsService
  };
  app.use('/api/v1/debt-parties', createDebtPartiesRouter(debtsRouterOpts));
  app.use('/api/v1/debt-events', createDebtEventsRouter(debtsRouterOpts));

  const assetsRouterOpts = {
    tokenVerifier: options.tokenVerifier,
    spaceMembershipLoader: options.spaceMembershipLoader,
    service: options.services?.assetsService
  };
  app.use('/api/v1/asset-holdings', createAssetHoldingsRouter(assetsRouterOpts));
  app.use('/api/v1/asset-trades', createAssetTradesRouter(assetsRouterOpts));

  app.use(
    '/api/v1/summaries',
    createSummariesRouter({
      tokenVerifier: options.tokenVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.summariesService
    })
  );

  app.use(
    '/api/v1/notifications',
    createNotificationsRouter({
      tokenVerifier: options.tokenVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.notificationsService
    })
  );

  app.use(
    '/api/v1/ai',
    createAiIntakeRouter({
      tokenVerifier: options.tokenVerifier,
      apiKeyVerifier: options.apiKeyVerifier,
      spaceMembershipLoader: options.spaceMembershipLoader,
      service: options.services?.aiIntakeService
    })
  );

  app.use(
    '/api/internal/jobs',
    createInternalJobsRouter({
      cronSecretProvider: options.cronSecretProvider,
      service: options.services?.internalJobsService
    })
  );

  if (options.extraRoutes) {
    for (const mount of options.extraRoutes) {
      app.use(mount.path, mount.router);
    }
  }

  app.use((req: Request, res: Response) => {
    sendError(res, 404, ErrorCodes.RESOURCE_NOT_FOUND, `Route not found: ${req.method} ${req.originalUrl}`, {
      requestId: req.requestId
    });
  });

  app.use(createErrorMiddleware(isProduction));
  return app;
}

const app = createApp();
export default app;
