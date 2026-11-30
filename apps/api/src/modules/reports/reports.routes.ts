import { Router } from 'express';
import { ReportsController } from './reports.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize, authorizeAny } from '../../middlewares/authorize.js';
import { validateBody } from '../../middlewares/validate.js';
import { PublishReportSchema } from '@lab/contracts';

export const reportsRouter = Router();

reportsRouter.use(authenticate);

reportsRouter.get(
  '/orders',
  authorizeAny('report:release', 'order:read'),
  ReportsController.listOrders
);

reportsRouter.get(
  '/orders/:orderId',
  authorizeAny('report:release', 'order:read'),
  ReportsController.getOrderReports
);

reportsRouter.post(
  '/orders/:orderId/publish',
  authorize('report:release'),
  validateBody(PublishReportSchema),
  ReportsController.publish
);
