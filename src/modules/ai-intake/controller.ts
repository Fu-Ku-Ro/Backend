import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../shared/http/response';
import { AiIntakeService } from './service';

export class AiIntakeController {
  constructor(private readonly service: AiIntakeService = new AiIntakeService()) {}

  ingest = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.ingest(req.spaceContext!, req.user!, req.body);
      sendSuccess(res, result.data, undefined, result.statusCode);
      return;
    } catch (err) {
      next(err);
    }
  };
}
