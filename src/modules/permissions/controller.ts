import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/http/response';
import { PermissionsService } from './service';

export class PermissionsController {
  constructor(private readonly service: PermissionsService = new PermissionsService()) {}

  getMemberPermissions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getMemberPermissions(
        req.spaceContext!,
        req.user!,
        String(req.params.membershipId)
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  replaceMemberPermissions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.replaceMemberPermissions(
        req.spaceContext!,
        req.user!,
        String(req.params.membershipId),
        req.body
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
