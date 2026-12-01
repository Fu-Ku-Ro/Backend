import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/http/response';
import { ListNotificationsQuery } from './schema';
import { NotificationsService } from './service';

export class NotificationsController {
  constructor(private readonly service: NotificationsService = new NotificationsService()) {}

  listNotifications = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listNotifications(
        req.spaceContext!,
        req.user!,
        req.query as unknown as ListNotificationsQuery
      );
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  markRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.markRead(req.spaceContext!, req.user!, String(req.params.notificationId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  markAllRead = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.markAllRead(req.spaceContext!, req.user!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
