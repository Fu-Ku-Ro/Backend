import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { ListTransactionsQuery } from './schema';
import { TransactionsService } from './service';

export class TransactionsController {
  constructor(private readonly service: TransactionsService = new TransactionsService()) {}

  listTransactions = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listTransactions(
        req.spaceContext!,
        req.query as unknown as ListTransactionsQuery
      );
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  getTransactionById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.getTransactionById(req.spaceContext!, String(req.params.transactionId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createTransaction = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createTransaction(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  updateTransaction = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.updateTransaction(
        req.spaceContext!,
        req.user!,
        String(req.params.transactionId),
        req.body
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  deleteTransaction = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.deleteTransaction(
        req.spaceContext!,
        req.user!,
        String(req.params.transactionId)
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
