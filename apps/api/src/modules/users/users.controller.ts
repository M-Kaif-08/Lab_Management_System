import { Request, Response, NextFunction } from 'express';
import { UsersService } from './users.service.js';

export class UsersController {
  static async listRoles(req: Request, res: Response, next: NextFunction) {
    try {
      res.json({ items: await UsersService.listRoles() });
    } catch (error) {
      next(error);
    }
  }

  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      res.json({ items: await UsersService.list(req.query as any) });
    } catch (error) {
      next(error);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const staff = await UsersService.create(req.body, req.user!.id);
      res.status(201).json(staff);
    } catch (error) {
      next(error);
    }
  }

  static async update(req: Request, res: Response, next: NextFunction) {
    try {
      const staff = await UsersService.update(req.params.id, req.body, req.user!.id);
      res.json(staff);
    } catch (error) {
      next(error);
    }
  }

  static async resetPassword(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await UsersService.resetPassword(req.params.id, req.body, req.user!.id);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
}
