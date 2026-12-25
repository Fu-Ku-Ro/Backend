import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { ListDebtEventsQuery, ListPartyContractsQuery } from './schema';
import { DebtsService } from './service';

export class DebtsController {
  constructor(private readonly service: DebtsService = new DebtsService()) {}

  listParties = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listParties(req.spaceContext!);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createParty = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createParty(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  updateParty = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.updateParty(req.spaceContext!, req.user!, String(req.params.partyId), req.body);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listPartyContracts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listPartyContracts(
        req.spaceContext!,
        String(req.params.partyId),
        req.query as unknown as ListPartyContractsQuery
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  listEvents = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listEvents(req.spaceContext!, req.query as unknown as ListDebtEventsQuery);
      sendSuccess(res, result.items, result.meta);
      return;
    } catch (err) {
      next(err);
    }
  };

  createEvent = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createEvent(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
