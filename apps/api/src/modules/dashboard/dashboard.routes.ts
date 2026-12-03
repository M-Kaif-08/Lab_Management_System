import { Router } from 'express';
import { DashboardController } from './dashboard.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { validateQuery } from '../../middlewares/validate.js';
import { DashboardQuerySchema } from '@lab/contracts';

export const dashboardRouter = Router();

dashboardRouter.use(authenticate);
dashboardRouter.get('/', validateQuery(DashboardQuerySchema), DashboardController.get);
