import { Router, Request, Response, NextFunction } from 'express';
import { db, storedFiles, reportVersions, reports, orders } from '@lab/db';
import { eq } from 'drizzle-orm';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorizeAny } from '../../middlewares/authorize.js';
import { HttpError } from '../../middlewares/errorHandler.js';
import { StorageService } from '../../services/storage.service.js';
import { PolicyService } from '../settings/policy.service.js';

export const filesRouter = Router();

filesRouter.use(authenticate);

filesRouter.get(
  '/:fileId/download',
  authorizeAny('report:release', 'order:read'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const [fileRow] = await db
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.id, req.params.fileId))
        .limit(1);

      if (!fileRow || fileRow.status !== 'ready') {
        throw new HttpError(404, 'File not found or not ready for download');
      }

      if (fileRow.purpose !== 'report') {
        throw new HttpError(403, 'Protected endpoint only serves released report artifacts');
      }

      // Only expose files linked to an explicitly released report_version
      const [rel] = await db
        .select({
          version: reportVersions.version,
          state: reportVersions.state,
          orderNumber: orders.orderNumber,
          orderId: reports.orderId
        })
        .from(reportVersions)
        .innerJoin(reports, eq(reportVersions.reportId, reports.id))
        .innerJoin(orders, eq(reports.orderId, orders.id))
        .where(eq(reportVersions.fileId, fileRow.id))
        .limit(1);

      if (!rel || rel.state !== 'released') {
        throw new HttpError(403, 'Unapproved or unreleased report artifacts cannot be downloaded');
      }

      // Routine delivery may wait for payment. Authorized reviewers must keep
      // access for review and corrections regardless of the payment state.
      const policy = await PolicyService.getPolicy();
      if (
        policy.requireFullPaymentForDelivery &&
        !(req.user?.permissions || []).includes('report:release')
      ) {
        const balance = await PolicyService.getOrderOutstanding(rel.orderId);
        if (balance.unpaid) {
          throw new HttpError(
            403,
            `Report delivery requires full payment. Outstanding balance: ${balance.outstanding}`
          );
        }
      }

      const bytes = await StorageService.readFileVerified(fileRow.storageKey, fileRow.sha256);

      res.setHeader('Content-Type', fileRow.mediaType);
      res.setHeader('Content-Length', String(bytes.byteLength));
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="Report-${rel.orderNumber}-v${rel.version}.pdf"`
      );
      res.send(bytes);
    } catch (error) {
      next(error);
    }
  }
);
