import { Request, Response, NextFunction } from 'express';
import { FinancialSummariesService } from './financial-summaries.service.js';

export class FinancialSummariesController {
  static async get(req: Request, res: Response, next: NextFunction) {
    try {
      const summary = await FinancialSummariesService.getSummaries(
        req.query.from as string | undefined,
        req.query.to as string | undefined
      );
      res.json(summary);
    } catch (error) {
      next(error);
    }
  }
}
