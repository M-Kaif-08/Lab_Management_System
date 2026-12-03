import { Router } from 'express';
import { UsersController } from './users.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validateBody, validateQuery } from '../../middlewares/validate.js';
import {
  CreateStaffSchema,
  ResetStaffPasswordSchema,
  StaffListQuerySchema,
  UpdateStaffSchema
} from '@lab/contracts';

export const usersRouter = Router();

usersRouter.use(authenticate, authorize('staff:manage'));

usersRouter.get('/roles', UsersController.listRoles);
usersRouter.get('/', validateQuery(StaffListQuerySchema), UsersController.list);
usersRouter.post('/', validateBody(CreateStaffSchema), UsersController.create);
usersRouter.patch('/:id', validateBody(UpdateStaffSchema), UsersController.update);
usersRouter.post('/:id/password', validateBody(ResetStaffPasswordSchema), UsersController.resetPassword);
