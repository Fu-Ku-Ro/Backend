import { NextFunction, Request, Response } from 'express';
import { sendCreated, sendSuccess } from '../../shared/http/response';
import { ListCategoriesQuery } from './schema';
import { CategoriesService } from './service';

export class CategoriesController {
  constructor(private readonly service: CategoriesService = new CategoriesService()) {}

  listCategories = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.listCategories(req.spaceContext!, req.query as unknown as ListCategoriesQuery);
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  createCategory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.createCategory(req.spaceContext!, req.user!, req.body);
      sendCreated(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  updateCategory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.updateCategory(
        req.spaceContext!,
        req.user!,
        String(req.params.categoryId),
        req.body
      );
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };

  archiveCategory = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await this.service.archiveCategory(req.spaceContext!, req.user!, String(req.params.categoryId));
      sendSuccess(res, result);
      return;
    } catch (err) {
      next(err);
    }
  };
}
