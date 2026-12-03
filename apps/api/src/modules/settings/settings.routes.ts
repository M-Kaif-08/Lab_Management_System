import { Router } from 'express';
import { SettingsController } from './settings.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validateBody } from '../../middlewares/validate.js';
import { ConfirmLabPolicySchema, UpdateLabPolicySchema } from '@lab/contracts';

export const settingsRouter = Router();

settingsRouter.use(authenticate);

settingsRouter.get('/policies', authorize('lab:manage'), SettingsController.getPolicies);
settingsRouter.put(
  '/policies',
  authorize('lab:manage'),
  validateBody(UpdateLabPolicySchema),
  SettingsController.updatePolicies
);
settingsRouter.post(
  '/policies/confirm',
  authorize('lab:manage'),
  validateBody(ConfirmLabPolicySchema),
  SettingsController.confirmPolicies
);
