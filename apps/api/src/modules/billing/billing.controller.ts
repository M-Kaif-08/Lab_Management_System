import { Request, Response, NextFunction } from 'express';
import { BillingService } from './billing.service.js';
import { PdfService } from '../../services/pdf.service.js';

export class BillingController {
  // Invoices ---------------------------------------------------------------

  static async issueInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await BillingService.issueInvoice(req.body, req.user!.id);
      res.status(201).json(invoice);
    } catch (error) {
      next(error);
    }
  }

  static async listInvoices(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await BillingService.listInvoices(req.query as any);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  static async getInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await BillingService.getInvoiceDetail(req.params.id);
      res.json(invoice);
    } catch (error) {
      next(error);
    }
  }

  static async outstanding(req: Request, res: Response, next: NextFunction) {
    try {
      const summary = await BillingService.getOutstandingSummary();
      res.json(summary);
    } catch (error) {
      next(error);
    }
  }

  static async createAdjustment(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await BillingService.createAdjustment(req.params.id, req.body, req.user!.id);
      res.status(201).json(invoice);
    } catch (error) {
      next(error);
    }
  }

  static async reverseAdjustment(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await BillingService.reverseAdjustment(
        req.params.id,
        req.params.adjustmentId,
        req.body,
        req.user!.id
      );
      res.status(201).json(invoice);
    } catch (error) {
      next(error);
    }
  }

  static async voidInvoice(req: Request, res: Response, next: NextFunction) {
    try {
      const invoice = await BillingService.voidInvoice(req.params.id, req.body, req.user!.id);
      res.json(invoice);
    } catch (error) {
      next(error);
    }
  }

  // Payments ---------------------------------------------------------------

  static async recordPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const receipt = await BillingService.recordPayment(req.body, req.user!.id);
      res.status(201).json(receipt);
    } catch (error) {
      next(error);
    }
  }

  static async listPayments(req: Request, res: Response, next: NextFunction) {
    try {
      const page = Number(req.query.page) || 1;
      const limit = Math.min(Number(req.query.limit) || 20, 100);
      const invoiceId = typeof req.query.invoiceId === 'string' ? req.query.invoiceId : undefined;
      const result = await BillingService.listPayments(invoiceId, page, limit);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  static async getPayment(req: Request, res: Response, next: NextFunction) {
    try {
      const payment = await BillingService.getPaymentDetail(req.params.id);
      res.json(payment);
    } catch (error) {
      next(error);
    }
  }

  static async recordReturn(req: Request, res: Response, next: NextFunction) {
    try {
      const receipt = await BillingService.recordReturn(req.params.id, req.body, req.user!.id);
      res.status(201).json(receipt);
    } catch (error) {
      next(error);
    }
  }

  static async listReturns(req: Request, res: Response, next: NextFunction) {
    try {
      const returns = await BillingService.listReturns(req.params.id);
      res.json({ items: returns });
    } catch (error) {
      next(error);
    }
  }

  // Receipts ---------------------------------------------------------------

  static async listReceipts(req: Request, res: Response, next: NextFunction) {
    try {
      const page = Number(req.query.page) || 1;
      const limit = Math.min(Number(req.query.limit) || 20, 100);
      const query = typeof req.query.query === 'string' ? req.query.query : undefined;
      const result = await BillingService.listReceipts(page, limit, query);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  static async getReceipt(req: Request, res: Response, next: NextFunction) {
    try {
      const receipt = await BillingService.getReceiptDetail(req.params.id);
      res.json(receipt);
    } catch (error) {
      next(error);
    }
  }

  static async downloadReceiptPdf(req: Request, res: Response, next: NextFunction) {
    try {
      const receipt = await BillingService.getReceiptDetail(req.params.id);
      const pdf = await PdfService.generateReceiptPdf(receipt.contentSnapshot);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="receipt-${receipt.receiptNumber}.pdf"`
      );
      res.send(pdf);
    } catch (error) {
      next(error);
    }
  }

  // Financial permissions ---------------------------------------------------

  static async listGrants(req: Request, res: Response, next: NextFunction) {
    try {
      const staffId = typeof req.query.staffId === 'string' ? req.query.staffId : undefined;
      const grants = await BillingService.listGrants(staffId);
      res.json({ items: grants });
    } catch (error) {
      next(error);
    }
  }

  static async myGrants(req: Request, res: Response, next: NextFunction) {
    try {
      const grants = await BillingService.listGrants(req.user!.id);
      res.json({ items: grants });
    } catch (error) {
      next(error);
    }
  }

  static async eligibleStaff(req: Request, res: Response, next: NextFunction) {
    try {
      const staff = await BillingService.listEligibleStaff();
      res.json({ items: staff });
    } catch (error) {
      next(error);
    }
  }

  static async grant(req: Request, res: Response, next: NextFunction) {
    try {
      const grant = await BillingService.grantPermission(req.body, req.user!.id);
      res.status(201).json(grant);
    } catch (error) {
      next(error);
    }
  }

  static async revoke(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await BillingService.revokePermission(req.params.id, req.user!.id);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
}
