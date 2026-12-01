import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { ListAssetHoldingsQuery, ListAssetTradesQuery } from './schema';
import { AssetsService } from './service';

export class AssetsController {
  constructor(private readonly service: AssetsService = new AssetsService()) {}

  listHoldings = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listHoldings(req.spaceContext!, req.query as unknown as ListAssetHoldingsQuery);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listTrades = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listTrades(req.spaceContext!, req.query as unknown as ListAssetTradesQuery);
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  createTrade = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createTrade(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
