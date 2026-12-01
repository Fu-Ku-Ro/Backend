import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/http/response';
import { InternalJobsService } from './service';

export class InternalJobsController {
  constructor(private readonly service: InternalJobsService = new InternalJobsService()) {}

  runMonthEndReset = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.runMonthEndReset(req.body ?? {});
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  runDailyWib = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.runDailyWib(req.body ?? {});
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
