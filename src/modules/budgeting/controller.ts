import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { GetBudgetsQuery, ListBudgetingRulesQuery } from './schema';
import { BudgetingService } from './service';

export class BudgetingController {
  constructor(private readonly service: BudgetingService = new BudgetingService()) {}

  getBudgets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getBudgets(req.spaceContext!, req.query as unknown as GetBudgetsQuery);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listRules = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listRules(req.spaceContext!, req.query as unknown as ListBudgetingRulesQuery);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createOrScheduleRule = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createOrScheduleRule(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  cancelScheduledRule = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.cancelScheduledRule(req.spaceContext!, req.user!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
