import { Request, Response, NextFunction } from 'express';
import { ReportsService } from './reports.service.js';

export class ReportsController {
  static async listOrders(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ReportsService.listOrdersForReports(req.query.query as string | undefined);
      res.json({ items: data });
    } catch (error) {
      next(error);
    }
  }

  static async getOrderReports(req: Request, res: Response, next: NextFunction) {
    try {
      const data = await ReportsService.getOrderReportDetails(req.params.orderId);
      res.json(data);
    } catch (error) {
      next(error);
    }
  }

  static async publish(req: Request, res: Response, next: NextFunction) {
    try {
      const userId = req.user!.id;
      const data = await ReportsService.publishReport(req.params.orderId, req.body || {}, userId);
      res.status(201).json(data);
    } catch (error) {
      next(error);
    }
  }
}
