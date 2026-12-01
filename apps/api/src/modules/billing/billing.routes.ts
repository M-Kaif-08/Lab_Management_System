import { Router } from 'express';
import { BillingController } from './billing.controller.js';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { validateBody, validateQuery } from '../../middlewares/validate.js';
import {
  IssueInvoiceSchema,
  InvoiceSearchQuerySchema,
  RecordPaymentSchema,
  CreateAdjustmentSchema,
  ReverseAdjustmentSchema,
  RecordReturnSchema,
  VoidInvoiceSchema,
  GrantFinancialPermissionSchema
} from '@lab/contracts';

export const invoicesRouter = Router();
invoicesRouter.use(authenticate);

invoicesRouter.get(
  '/',
  authorize('billing:manage'),
  validateQuery(InvoiceSearchQuerySchema),
  BillingController.listInvoices
);

invoicesRouter.get('/outstanding', authorize('billing:manage'), BillingController.outstanding);

invoicesRouter.post(
  '/issue',
  authorize('billing:manage'),
  validateBody(IssueInvoiceSchema),
  BillingController.issueInvoice
);

invoicesRouter.get('/:id', authorize('billing:manage'), BillingController.getInvoice);

invoicesRouter.post(
  '/:id/adjustments',
  authorize('billing:manage'),
  validateBody(CreateAdjustmentSchema),
  BillingController.createAdjustment
);

invoicesRouter.post(
  '/:id/adjustments/:adjustmentId/reverse',
  authorize('billing:manage'),
  validateBody(ReverseAdjustmentSchema),
  BillingController.reverseAdjustment
);

invoicesRouter.post(
  '/:id/void',
  authorize('billing:manage'),
  validateBody(VoidInvoiceSchema),
  BillingController.voidInvoice
);

// ---------------------------------------------------------------------------

export const paymentsRouter = Router();
paymentsRouter.use(authenticate);

paymentsRouter.get('/', authorize('billing:manage'), BillingController.listPayments);

paymentsRouter.post(
  '/',
  authorize('billing:manage'),
  validateBody(RecordPaymentSchema),
  BillingController.recordPayment
);

paymentsRouter.get('/:id', authorize('billing:manage'), BillingController.getPayment);

paymentsRouter.get('/:id/returns', authorize('billing:manage'), BillingController.listReturns);

paymentsRouter.post(
  '/:id/returns',
  authorize('billing:manage'),
  validateBody(RecordReturnSchema),
  BillingController.recordReturn
);

// ---------------------------------------------------------------------------

export const receiptsRouter = Router();
receiptsRouter.use(authenticate);

receiptsRouter.get('/', authorize('billing:manage'), BillingController.listReceipts);
receiptsRouter.get('/:id', authorize('billing:manage'), BillingController.getReceipt);
receiptsRouter.get('/:id/pdf', authorize('billing:manage'), BillingController.downloadReceiptPdf);

// ---------------------------------------------------------------------------

export const financialPermissionsRouter = Router();
financialPermissionsRouter.use(authenticate);

// Any signed-in user may inspect their own financial grants (used by the UI).
financialPermissionsRouter.get('/me', BillingController.myGrants);
financialPermissionsRouter.get('/staff', authorize('staff:manage'), BillingController.eligibleStaff);
financialPermissionsRouter.get('/', authorize('staff:manage'), BillingController.listGrants);
financialPermissionsRouter.post(
  '/',
  authorize('staff:manage'),
  validateBody(GrantFinancialPermissionSchema),
  BillingController.grant
);
financialPermissionsRouter.delete('/:id', authorize('staff:manage'), BillingController.revoke);
