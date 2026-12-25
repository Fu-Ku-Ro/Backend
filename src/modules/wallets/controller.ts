import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { ListWalletOpsQuery, ListWalletsQuery } from './schema';
import { WalletsService } from './service';

export class WalletsController {
  constructor(private readonly service: WalletsService = new WalletsService()) {}

  listWallets = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listWallets(req.spaceContext!, req.query as unknown as ListWalletsQuery);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createWallet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createWallet(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  updateWallet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.updateWallet(
        req.spaceContext!,
        req.user!,
        String(req.params.walletId),
        req.body
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  archiveWallet = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.archiveWallet(req.spaceContext!, req.user!, String(req.params.walletId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listTransfers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listTransfers(req.spaceContext!, req.query as unknown as ListWalletOpsQuery);
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  createTransfer = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createTransfer(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listAdjustments = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listAdjustments(req.spaceContext!, req.query as unknown as ListWalletOpsQuery);
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  createAdjustment = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createAdjustment(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
