import { Request, Response, NextFunction } from 'express';
import { PolicyService } from './policy.service.js';

export class SettingsController {
  static async getPolicies(req: Request, res: Response, next: NextFunction) {
    try {
      res.json(await PolicyService.getPolicyDto());
    } catch (error) {
      next(error);
    }
  }

  static async updatePolicies(req: Request, res: Response, next: NextFunction) {
    try {
      const policy = await PolicyService.updatePolicy(req.body, req.user!.id);
      res.json(policy);
    } catch (error) {
      next(error);
    }
  }

  static async confirmPolicies(req: Request, res: Response, next: NextFunction) {
    try {
      const policy = await PolicyService.confirmPolicy(req.body, req.user!.id);
      res.json(policy);
    } catch (error) {
      next(error);
    }
  }
}
