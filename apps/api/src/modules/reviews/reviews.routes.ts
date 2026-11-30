import { Router } from 'express';
import { ReviewsController } from './reviews.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validateBody, validateQuery } from '../../middlewares/validate.js';
import { ReviewDecisionSchema, ReviewQueueQuerySchema } from '@lab/contracts';

export const reviewsRouter = Router();

reviewsRouter.use(authenticate);

reviewsRouter.get(
  '/queue',
  authorize('result:approve'),
  validateQuery(ReviewQueueQuerySchema),
  ReviewsController.queue
);

reviewsRouter.post(
  '/:resultSetId/decide',
  authorize('result:approve'),
  validateBody(ReviewDecisionSchema),
  ReviewsController.decide
);
