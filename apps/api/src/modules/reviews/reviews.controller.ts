import { Request, Response, NextFunction } from 'express';
import { ReviewsService } from './reviews.service.js';

export class ReviewsController {
  static async queue(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ReviewsService.getQueue(req.query as any);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async decide(req: Request, res: Response, next: NextFunction) {
    try {
      const reviewerId = req.user!.id;
      const data = await ReviewsService.decide(
        req.params.resultSetId,
        req.body,
        reviewerId,
        req.user!.roles || []
      );
      res.json(data);
    } catch (error) {
      next(error);
    }
  }
}
