import { Request, Response, NextFunction } from 'express';
import { ResultsService } from './results.service.js';

export class ResultsController {
  static async queue(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ResultsService.getWorkQueue(req.query as any);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async getOrderItemWorkspace(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ResultsService.getOrderItemWorkspace(req.params.orderItemId);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async getResultSet(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ResultsService.getResultSetById(req.params.resultSetId);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async saveDraft(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user!.id;
      const data = await ResultsService.saveDraft(req.body, userId);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async submit(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user!.id;
      const data = await ResultsService.submitResultSet(req.params.resultSetId, req.body, userId);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async amend(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user!.id;
      const data = await ResultsService.createAmendment(req.params.orderItemId, req.body, userId);
      res.status(201).json(data);
    } catch (error) {
      next(error);
    }
  }
}
