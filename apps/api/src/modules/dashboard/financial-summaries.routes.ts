import { Router } from 'express';
import { FinancialSummariesController } from './financial-summaries.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validateQuery } from '../../middlewares/validate.js';
import { FinancialSummaryQuerySchema } from '@lab/contracts';

export const financialSummariesRouter = Router();

financialSummariesRouter.use(authenticate, authorize('billing:manage'));
financialSummariesRouter.get(
  '/',
  validateQuery(FinancialSummaryQuerySchema),
  FinancialSummariesController.get
);
