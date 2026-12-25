import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { SpacesService } from './service';

export class SpacesController {
  constructor(private readonly service: SpacesService = new SpacesService()) {}

  createSpace = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createSpace(req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  getSpace = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getSpace(req.spaceContext!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  renameSpace = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.renameSpace(req.spaceContext!, req.user!, req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  joinSpace = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.joinSpace(req.user!, req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  leaveSpace = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.leaveSpace(req.spaceContext!, req.user!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listMembers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listMembers(req.spaceContext!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  removeMember = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.removeMember(req.spaceContext!, req.user!, String(req.params.membershipId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  transferOwnership = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.transferOwnership(req.spaceContext!, req.user!, req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createInvite(req.spaceContext!, req.user!);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listInvites = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listInvites(req.spaceContext!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  revokeInvite = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.revokeInvite(req.spaceContext!, req.user!, String(req.params.inviteId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
