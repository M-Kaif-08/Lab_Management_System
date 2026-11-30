import { Router } from 'express';
import { ResultsController } from './results.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize, authorizeAny } from '../../middlewares/authorize.js';
import { validateBody, validateQuery } from '../../middlewares/validate.js';
import {
  SaveDraftResultSchema,
  SubmitResultSchema,
  AmendResultSchema,
  ResultWorkQueueQuerySchema
} from '@lab/contracts';

export const resultsRouter = Router();

resultsRouter.use(authenticate);

resultsRouter.get(
  '/queue',
  authorizeAny('result:enter', 'result:approve', 'order:read'),
  validateQuery(ResultWorkQueueQuerySchema),
  ResultsController.queue
);

resultsRouter.get(
  '/order-items/:orderItemId',
  authorizeAny('result:enter', 'result:approve', 'order:read'),
  ResultsController.getOrderItemWorkspace
);

resultsRouter.get(
  '/:resultSetId',
  authorizeAny('result:enter', 'result:approve', 'order:read'),
  ResultsController.getResultSet
);

resultsRouter.post(
  '/draft',
  authorize('result:enter'),
  validateBody(SaveDraftResultSchema),
  ResultsController.saveDraft
);

resultsRouter.post(
  '/:resultSetId/submit',
  authorize('result:enter'),
  validateBody(SubmitResultSchema),
  ResultsController.submit
);

resultsRouter.post(
  '/order-items/:orderItemId/amend',
  authorizeAny('result:enter', 'result:approve'),
  validateBody(AmendResultSchema),
  ResultsController.amend
);
