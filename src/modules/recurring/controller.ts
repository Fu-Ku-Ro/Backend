import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { ListRecurringLogsQuery, ListRecurringSchedulesQuery } from './schema';
import { RecurringService } from './service';

export class RecurringController {
  constructor(private readonly service: RecurringService = new RecurringService()) {}

  listSchedules = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listSchedules(
        req.spaceContext!,
        req.query as unknown as ListRecurringSchedulesQuery
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createSchedule = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createSchedule(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  updateSchedule = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.updateSchedule(
        req.spaceContext!,
        req.user!,
        String(req.params.scheduleId),
        req.body
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  deleteSchedule = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.deleteSchedule(req.spaceContext!, req.user!, String(req.params.scheduleId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listLogs = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listLogs(req.spaceContext!, req.query as unknown as ListRecurringLogsQuery);
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  retryLog = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.retryLog(req.spaceContext!, req.user!, String(req.params.logId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
