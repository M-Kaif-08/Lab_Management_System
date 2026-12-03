import { Request, Response, NextFunction } from 'express';
import { DashboardService } from './dashboard.service.js';

export class DashboardController {
  static async get(req: Request, res: Response, next: NextFunction) {
    try {
      const includeFinancial = (req.user?.permissions || []).includes('billing:manage');
      const dashboard = await DashboardService.getDashboard(req.query.date as string | undefined, includeFinancial);
      res.json(dashboard);
    } catch (error) {
      next(error);
    }
  }
}
