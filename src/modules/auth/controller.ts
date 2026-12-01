import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { AuthService } from './service';

export class AuthController {
  constructor(private readonly service: AuthService = new AuthService()) {}

  getMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getMe(req.user!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  updateMe = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.updateMe(req.user!, req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  registerFcmToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.registerFcmToken(req.user!, req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  unregisterFcmToken = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.unregisterFcmToken(req.user!, req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listApiKeys = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listApiKeys(req.user!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createApiKey = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createApiKey(req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  revokeApiKey = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.revokeApiKey(req.user!, String(req.params.keyId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
