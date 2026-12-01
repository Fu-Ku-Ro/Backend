import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/http/response';
import { SummariesService } from './service';

export class SummariesController {
  constructor(private readonly service: SummariesService = new SummariesService()) {}

  getMonthlySummary = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getMonthlySummary(req.spaceContext!, String(req.params.yearMonth));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
