import { Router } from 'express';
import { AuditController } from './audit.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validateQuery } from '../../middlewares/validate.js';
import { AuditSearchQuerySchema } from '@lab/contracts';

export const auditRouter = Router();

auditRouter.use(authenticate, authorize('audit:read'));
auditRouter.get(
  '/',
  validateQuery(AuditSearchQuerySchema),
  AuditController.list
);
