import crypto from 'crypto';
import {
  db,
  orders,
  orderItems,
  patients,
  labProfiles,
  staffMembers,
  staffPermissions,
  auditLogs,
  numberCounters,
  invoices,
  invoiceItems,
  invoiceAdjustments,
  payments,
  paymentReturns,
  receipts,
  idempotencyRecords
} from '@lab/db';
import { and, eq, or, ilike, desc, asc, inArray, sql } from 'drizzle-orm';
import {
  IssueInvoiceInput,
  InvoiceSearchQuery,
  RecordPaymentInput,
  CreateAdjustmentInput,
  ReverseAdjustmentInput,
  RecordReturnInput,
  VoidInvoiceInput,
  GrantFinancialPermissionInput,
  FinancialPermission
} from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';

type Tx = any;

const CENTS = 100n;

function toCents(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  const text = String(value).trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(text)) {
    throw new HttpError(400, `Invalid monetary amount: ${text}`);
  }
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole, fraction = ''] = unsigned.split('.');
  const cents = BigInt(whole) * CENTS + BigInt(fraction.padEnd(2, '0'));
  return negative ? -cents : cents;
}

function fromCents(cents: bigint | number): string {
  const value = typeof cents === 'bigint' ? cents : BigInt(cents);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / CENTS;
  const fraction = abs % CENTS;
  return `${negative ? '-' : ''}${whole}.${fraction.toString().padStart(2, '0')}`;
}

function sumCents(values: Array<string | number>): bigint {
  return values.reduce((total, value) => total + toCents(value), 0n);
}

function stableStringify(value: any): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
}

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function paymentState(status: string, adjusted: bigint, netPaid: bigint, outstanding: bigint, refundDue: bigint): string {
  if (status === 'void') return 'void';
  if (refundDue > 0n) return 'overpaid';
  if (netPaid === 0n) return 'unpaid';
  if (outstanding === 0n) return 'paid';
  return 'partially_paid';
}

interface InvoiceBalances {
  adjustedTotal: bigint;
  netPaid: bigint;
  outstanding: bigint;
  refundDue: bigint;
}

export class BillingService {
  // -----------------------------------------------------------------------
  // Small helpers
  // -----------------------------------------------------------------------

  private static async assertFinancialPermission(tx: Tx, staffId: string, permission: FinancialPermission) {
    const [grant] = await tx
      .select({ id: staffPermissions.id })
      .from(staffPermissions)
      .where(and(eq(staffPermissions.staffId, staffId), eq(staffPermissions.permission, permission)))
      .limit(1);
    if (!grant) {
      throw new HttpError(403, `Explicit financial grant required: ${permission}`);
    }
  }

  private static async nextCounter(tx: Tx, kind: string, prefix: string): Promise<string> {
    const [row] = await tx
      .insert(numberCounters)
      .values({ kind, period: 'all', nextValue: 1 })
      .onConflictDoUpdate({
        target: [numberCounters.kind, numberCounters.period],
        set: { nextValue: sql`${numberCounters.nextValue} + 1` }
      })
      .returning({ value: numberCounters.nextValue });
    return `${prefix}-${String(Number(row.value)).padStart(8, '0')}`;
  }

  private static assertNotFuture(value: string | undefined, label: string) {
    if (!value) return;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) throw new HttpError(400, `${label} is not a valid date-time`);
    if (parsed.getTime() > Date.now() + 5 * 60 * 1000) {
      throw new HttpError(400, `${label} cannot be in the future`);
    }
  }

  private static async withIdempotency<T>(
    tx: Tx,
    actorId: string,
    key: string,
    operation: string,
    payload: unknown,
    execute: () => Promise<{ resourceType: string; resourceId: string; response: T }>,
    load: (resourceType: string, resourceId: string) => Promise<T>
  ): Promise<T> {
    // Serialize retries for the same actor/key before touching business rows.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${actorId}:${key}`}, 0))`);

    const [existing] = await tx
      .select()
      .from(idempotencyRecords)
      .where(
        and(eq(idempotencyRecords.actorId, actorId), eq(idempotencyRecords.requestKey, key))
      )
      .limit(1);

    const requestHash = crypto
      .createHash('sha256')
      .update(stableStringify(payload))
      .digest();

    if (existing) {
      if (existing.operation !== operation || !Buffer.from(existing.requestHash).equals(requestHash)) {
        throw new HttpError(409, 'Idempotency key was already used with a different request');
      }
      return load(existing.resourceType, existing.resourceId);
    }

    const result = await execute();

    await tx.insert(idempotencyRecords).values({
      actorId,
      requestKey: key,
      operation,
      requestHash,
      resourceType: result.resourceType,
      resourceId: result.resourceId
    });

    return result.response;
  }

  private static async lockInvoice(tx: Tx, invoiceId: string) {
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(eq(invoices.id, invoiceId))
      .for('update')
      .limit(1);
    if (!invoice) throw new HttpError(404, 'Invoice not found');
    return invoice;
  }

  private static assertIssued(invoice: any) {
    if (invoice.status !== 'issued') {
      throw new HttpError(409, 'This invoice is void and accepts no financial entries');
    }
  }

  private static async computeBalances(tx: Tx, invoice: any): Promise<InvoiceBalances> {
    if (invoice.status === 'void') {
      return { adjustedTotal: 0n, netPaid: 0n, outstanding: 0n, refundDue: 0n };
    }

    const adjustments = await tx
      .select({ kind: invoiceAdjustments.kind, amount: invoiceAdjustments.amount })
      .from(invoiceAdjustments)
      .where(eq(invoiceAdjustments.invoiceId, invoice.id));

    let adjustedTotal = toCents(invoice.total);
    for (const adjustment of adjustments) {
      adjustedTotal +=
        adjustment.kind === 'debit' ? toCents(adjustment.amount) : -toCents(adjustment.amount);
    }

    const paymentRows = await tx
      .select({ id: payments.id, amount: payments.amount })
      .from(payments)
      .where(eq(payments.invoiceId, invoice.id));

    const paymentIds = paymentRows.map((p: any) => p.id);
    const returnRows =
      paymentIds.length > 0
        ? await tx
            .select({ amount: paymentReturns.amount })
            .from(paymentReturns)
            .where(inArray(paymentReturns.paymentId, paymentIds))
        : [];

    const netPaid = sumCents(paymentRows.map((p: any) => p.amount)) - sumCents(returnRows.map((r: any) => r.amount));

    return {
      adjustedTotal,
      netPaid,
      outstanding: adjustedTotal > netPaid ? adjustedTotal - netPaid : 0n,
      refundDue: netPaid > adjustedTotal ? netPaid - adjustedTotal : 0n
    };
  }

  private static labSnapshot(profile: any) {
    return {
      name: profile.name,
      tagline: profile.tagline,
      phone: profile.phone,
      email: profile.email,
      address: profile.address,
      city: profile.city,
      country: profile.country,
      timezone: profile.timezone,
      reportHeader: profile.reportHeader,
      reportFooter: profile.reportFooter
    };
  }

  // -----------------------------------------------------------------------
  // Invoice issuance / retrieval
  // -----------------------------------------------------------------------

  static async issueInvoice(input: IssueInvoiceInput, actorId: string) {
    return db.transaction(async (tx) => {
      return this.withIdempotency(
        tx,
        actorId,
        input.idempotencyKey,
        'invoice.issue',
        { orderId: input.orderId, lineDiscounts: input.lineDiscounts },
        async () => {
          // Lock the order first so prices/items cannot change while issuing.
          const [order] = await tx
            .select()
            .from(orders)
            .where(eq(orders.id, input.orderId))
            .for('update')
            .limit(1);
          if (!order) throw new HttpError(404, 'Order not found');
          if (order.status === 'cancelled') {
            throw new HttpError(400, 'Cannot issue an invoice for a cancelled order');
          }

          const [existing] = await tx
            .select({ id: invoices.id })
            .from(invoices)
            .where(eq(invoices.orderId, order.id))
            .limit(1);
          if (existing) throw new HttpError(409, 'An invoice already exists for this order');

          const items = await tx
            .select()
            .from(orderItems)
            .where(eq(orderItems.orderId, order.id))
            .orderBy(asc(orderItems.createdAt), asc(orderItems.id));

          const activeItems = items.filter((item: any) => item.status !== 'cancelled');
          if (activeItems.length === 0) {
            throw new HttpError(400, 'An invoice requires at least one non-cancelled order line');
          }

          const discounts = new Map<string, { amount: string; reason: string }>();
          for (const discount of input.lineDiscounts) {
            if (discounts.has(discount.orderItemId)) {
              throw new HttpError(400, 'Duplicate discount for the same order item');
            }
            if (!activeItems.some((item: any) => item.id === discount.orderItemId)) {
              throw new HttpError(400, 'Discount refers to an order item that is not billable');
            }
            discounts.set(discount.orderItemId, {
              amount: discount.discountAmount,
              reason: discount.discountReason
            });
          }

          if (discounts.size > 0) {
            await this.assertFinancialPermission(tx, actorId, 'discount');
          }

          const [profile] = await tx.select().from(labProfiles).limit(1);
          if (!profile) throw new HttpError(500, 'Lab profile is not configured');

          const currencyCode = /^[A-Z]{3}$/.test(profile.currency)
            ? profile.currency
            : String(profile.currency || 'PKR').toUpperCase().slice(0, 3);

          let subtotal = 0n;
          let discountTotal = 0n;
          const lineRows: Array<{
            orderItemId: string;
            position: number;
            description: string;
            unitPrice: bigint;
            discountAmount: bigint;
            discountReason: string | null;
          }> = [];

          activeItems.forEach((item: any, index: number) => {
            const unitPrice = toCents(item.priceAtOrder);
            const discount = discounts.get(item.id);
            const discountAmount = discount ? toCents(discount.amount) : 0n;
            if (discountAmount > unitPrice) {
              throw new HttpError(400, 'A line discount cannot exceed the line price');
            }
            subtotal += unitPrice;
            discountTotal += discountAmount;
            lineRows.push({
              orderItemId: item.id,
              position: index,
              description: `${item.testCode ? `${item.testCode} - ` : ''}${item.testName}`,
              unitPrice,
              discountAmount,
              discountReason: discount?.reason ?? null
            });
          });

          const invoiceNumber = await this.nextCounter(tx, 'invoice', 'INV');
          const total = subtotal - discountTotal;

          const [invoice] = await tx
            .insert(invoices)
            .values({
              invoiceNumber,
              orderId: order.id,
              currencyCode,
              patientSnapshot: order.patientSnapshot || {},
              labSnapshot: this.labSnapshot(profile),
              status: 'issued',
              issuedBy: actorId,
              subtotal: fromCents(subtotal),
              discountTotal: fromCents(discountTotal),
              total: fromCents(total)
            })
            .returning();

          await tx.insert(invoiceItems).values(
            lineRows.map((line) => ({
              invoiceId: invoice.id,
              orderItemId: line.orderItemId,
              position: line.position,
              description: line.description,
              quantity: 1,
              unitPrice: fromCents(line.unitPrice),
              discountAmount: fromCents(line.discountAmount),
              discountReason: line.discountReason,
              lineTotal: fromCents(line.unitPrice - line.discountAmount)
            }))
          );

          await tx.insert(auditLogs).values({
            staffId: actorId,
            action: 'ISSUE_INVOICE',
            entityType: 'invoice',
            entityId: invoice.id,
            details: {
              invoiceNumber,
              orderId: order.id,
              orderNumber: order.orderNumber,
              subtotal: fromCents(subtotal),
              discountTotal: fromCents(discountTotal),
              total: fromCents(total),
              currencyCode
            }
          });

          return {
            resourceType: 'invoice',
            resourceId: invoice.id,
            response: await this.getInvoiceDetail(invoice.id, tx)
          };
        },
        async (_resourceType, resourceId) => this.getInvoiceDetail(resourceId, tx)
      );
    });
  }

  static async getInvoiceDetail(invoiceId: string, tx: Tx = db) {
    const [row] = await tx
      .select({
        invoice: invoices,
        orderNumber: orders.orderNumber,
        issuedByName: staffMembers.fullName
      })
      .from(invoices)
      .innerJoin(orders, eq(invoices.orderId, orders.id))
      .leftJoin(staffMembers, eq(invoices.issuedBy, staffMembers.id))
      .where(eq(invoices.id, invoiceId))
      .limit(1);

    if (!row) throw new HttpError(404, 'Invoice not found');
    const invoice = row.invoice;

    const [items, adjustments, paymentRows, balances] = await Promise.all([
      tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invoice.id)).orderBy(asc(invoiceItems.position)),
      tx
        .select()
        .from(invoiceAdjustments)
        .where(eq(invoiceAdjustments.invoiceId, invoice.id))
        .orderBy(asc(invoiceAdjustments.createdAt), asc(invoiceAdjustments.id)),
      tx.select().from(payments).where(eq(payments.invoiceId, invoice.id)).orderBy(asc(payments.receivedAt), asc(payments.id)),
      this.computeBalances(tx, invoice)
    ]);

    const paymentIds = paymentRows.map((p: any) => p.id);
    const [returnRows, receiptRows] = await Promise.all([
      paymentIds.length > 0
        ? tx
            .select()
            .from(paymentReturns)
            .where(inArray(paymentReturns.paymentId, paymentIds))
            .orderBy(asc(paymentReturns.occurredAt), asc(paymentReturns.id))
        : Promise.resolve([]),
      paymentIds.length > 0
        ? tx.select().from(receipts).where(inArray(receipts.paymentId, paymentIds))
        : Promise.resolve([])
    ]);

    const returnedByPayment = new Map<string, bigint>();
    for (const ret of returnRows) {
      returnedByPayment.set(
        ret.paymentId,
        (returnedByPayment.get(ret.paymentId) || 0n) + toCents(ret.amount)
      );
    }
    const receiptByPayment = new Map<string, string>();
    for (const receipt of receiptRows) {
      if (receipt.paymentId) receiptByPayment.set(receipt.paymentId, receipt.receiptNumber);
    }

    return {
      ...invoice,
      orderNumber: row.orderNumber,
      issuedByName: row.issuedByName,
      issuedAt: iso(invoice.issuedAt),
      createdAt: iso(invoice.createdAt),
      updatedAt: iso(invoice.updatedAt),
      voidedAt: iso(invoice.voidedAt),
      subtotal: fromCents(toCents(invoice.subtotal)),
      discountTotal: fromCents(toCents(invoice.discountTotal)),
      total: fromCents(toCents(invoice.total)),
      adjustedTotal: fromCents(balances.adjustedTotal),
      netPaid: fromCents(balances.netPaid),
      outstanding: fromCents(balances.outstanding),
      refundDue: fromCents(balances.refundDue),
      paymentState: paymentState(
        invoice.status,
        balances.adjustedTotal,
        balances.netPaid,
        balances.outstanding,
        balances.refundDue
      ),
      items: items.map((item: any) => ({
        ...item,
        unitPrice: fromCents(toCents(item.unitPrice)),
        discountAmount: fromCents(toCents(item.discountAmount)),
        lineTotal: fromCents(toCents(item.lineTotal)),
        createdAt: iso(item.createdAt)
      })),
      adjustments: adjustments.map((adjustment: any) => ({
        ...adjustment,
        amount: fromCents(toCents(adjustment.amount)),
        createdAt: iso(adjustment.createdAt)
      })),
      payments: paymentRows.map((payment: any) => ({
        ...payment,
        amount: fromCents(toCents(payment.amount)),
        returnedAmount: fromCents(returnedByPayment.get(payment.id) || 0n),
        receiptNumber: receiptByPayment.get(payment.id) || null,
        receivedAt: iso(payment.receivedAt),
        createdAt: iso(payment.createdAt)
      })),
      returns: returnRows.map((ret: any) => ({
        ...ret,
        amount: fromCents(toCents(ret.amount)),
        occurredAt: iso(ret.occurredAt),
        createdAt: iso(ret.createdAt)
      }))
    };
  }

  static async listInvoices(query: InvoiceSearchQuery) {
    const conditions: any[] = [];
    if (query.query) {
      const like = `%${query.query}%`;
      conditions.push(
        or(
          ilike(invoices.invoiceNumber, like),
          ilike(orders.orderNumber, like),
          ilike(patients.fullName, like),
          ilike(patients.mrn, like)
        )
      );
    }
    if (query.status) conditions.push(eq(invoices.status, query.status));

    const rows = await db
      .select({ id: invoices.id })
      .from(invoices)
      .innerJoin(orders, eq(invoices.orderId, orders.id))
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(invoices.issuedAt), desc(invoices.id))
      .limit(2000);

    const details = [];
    for (const row of rows) {
      details.push(await this.getInvoiceDetail(row.id));
    }
    const filtered = query.outstandingOnly
      ? details.filter((invoice) => Number(invoice.outstanding) > 0)
      : details;

    const total = filtered.length;
    const offset = (query.page - 1) * query.limit;
    return {
      items: filtered.slice(offset, offset + query.limit),
      total,
      page: query.page,
      limit: query.limit
    };
  }

  static async getOutstandingSummary() {
    const rows = await db
      .select({ id: invoices.id })
      .from(invoices)
      .where(eq(invoices.status, 'issued'))
      .orderBy(desc(invoices.issuedAt), desc(invoices.id))
      .limit(5000);

    const items = [];
    let totalOutstanding = 0n;
    for (const row of rows) {
      const detail = await this.getInvoiceDetail(row.id);
      if (Number(detail.outstanding) > 0) {
        items.push(detail);
        totalOutstanding += toCents(detail.outstanding);
      }
    }

    return {
      items,
      count: items.length,
      totalOutstanding: fromCents(totalOutstanding)
    };
  }

  // -----------------------------------------------------------------------
  // Payments and receipts
  // -----------------------------------------------------------------------

  static async recordPayment(input: RecordPaymentInput, actorId: string) {
    return db.transaction(async (tx) => {
      return this.withIdempotency(
        tx,
        actorId,
        input.idempotencyKey,
        'payment.record',
        {
          invoiceId: input.invoiceId,
          amount: input.amount,
          method: input.method,
          externalReference: input.externalReference ?? null,
          receivedAt: input.receivedAt ?? null
        },
        async () => {
          const invoice = await this.lockInvoice(tx, input.invoiceId);
          this.assertIssued(invoice);

          const before = await this.computeBalances(tx, invoice);
          const amount = toCents(input.amount);
          if (amount > before.outstanding) {
            throw new HttpError(400, `Payment exceeds the outstanding balance of ${fromCents(before.outstanding)}`);
          }

          this.assertNotFuture(input.receivedAt, 'Payment time');
          const receivedAt = input.receivedAt ? new Date(input.receivedAt) : new Date();

          const [payment] = await tx
            .insert(payments)
            .values({
              invoiceId: invoice.id,
              amount: fromCents(amount),
              method: input.method,
              externalReference: input.externalReference ?? null,
              receivedAt,
              recordedBy: actorId
            })
            .returning();

          const after = await this.computeBalances(tx, invoice);
          const receiptNumber = await this.nextCounter(tx, 'receipt', 'RCT');

          const [profile] = await tx.select().from(labProfiles).limit(1);
          const [actor] = await tx.select().from(staffMembers).where(eq(staffMembers.id, actorId)).limit(1);

          const [receipt] = await tx
            .insert(receipts)
            .values({
              receiptNumber,
              paymentId: payment.id,
              contentSnapshot: {
                schemaVersion: 1,
                kind: 'payment',
                lab: invoice.labSnapshot || (profile ? this.labSnapshot(profile) : {}),
                patient: invoice.patientSnapshot,
                invoiceNumber: invoice.invoiceNumber,
                receiptNumber,
                amount: fromCents(amount),
                currencyCode: invoice.currencyCode,
                method: input.method,
                externalReference: input.externalReference ?? null,
                eventTime: receivedAt.toISOString(),
                recordedBy: { id: actorId, fullName: actor?.fullName ?? 'Staff' },
                balanceAtIssuance: {
                  adjustedTotal: fromCents(after.adjustedTotal),
                  netPaid: fromCents(after.netPaid),
                  outstanding: fromCents(after.outstanding),
                  refundDue: fromCents(after.refundDue)
                }
              },
              issuedBy: actorId
            })
            .returning();

          await tx.insert(auditLogs).values({
            staffId: actorId,
            action: 'RECORD_PAYMENT',
            entityType: 'payment',
            entityId: payment.id,
            details: {
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
              receiptNumber,
              amount: fromCents(amount),
              method: input.method,
              outstandingAfter: fromCents(after.outstanding)
            }
          });

          return {
            resourceType: 'receipt',
            resourceId: receipt.id,
            response: await this.getReceiptDetail(receipt.id, tx)
          };
        },
        async (_resourceType, resourceId) => this.getReceiptDetail(resourceId, tx)
      );
    });
  }

  static async listPayments(invoiceId: string | undefined, page: number, limit: number) {
    const where = invoiceId ? eq(payments.invoiceId, invoiceId) : undefined;
    const rows = await db
      .select({
        payment: payments,
        invoiceNumber: invoices.invoiceNumber,
        recordedByName: staffMembers.fullName,
        receiptNumber: receipts.receiptNumber
      })
      .from(payments)
      .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
      .leftJoin(staffMembers, eq(payments.recordedBy, staffMembers.id))
      .leftJoin(receipts, eq(receipts.paymentId, payments.id))
      .where(where)
      .orderBy(desc(payments.receivedAt), desc(payments.id))
      .limit(limit)
      .offset((page - 1) * limit);

    return {
      items: rows.map((row: any) => ({
        ...row.payment,
        amount: fromCents(toCents(row.payment.amount)),
        invoiceNumber: row.invoiceNumber,
        recordedByName: row.recordedByName,
        receiptNumber: row.receiptNumber,
        receivedAt: iso(row.payment.receivedAt),
        createdAt: iso(row.payment.createdAt)
      })),
      page,
      limit
    };
  }

  static async getPaymentDetail(paymentId: string) {
    const [row] = await db
      .select({
        payment: payments,
        invoice: invoices,
        recordedByName: staffMembers.fullName
      })
      .from(payments)
      .innerJoin(invoices, eq(payments.invoiceId, invoices.id))
      .leftJoin(staffMembers, eq(payments.recordedBy, staffMembers.id))
      .where(eq(payments.id, paymentId))
      .limit(1);
    if (!row) throw new HttpError(404, 'Payment not found');

    const returns = await db
      .select()
      .from(paymentReturns)
      .where(eq(paymentReturns.paymentId, paymentId))
      .orderBy(asc(paymentReturns.occurredAt), asc(paymentReturns.id));

    return {
      ...row.payment,
      amount: fromCents(toCents(row.payment.amount)),
      invoiceNumber: row.invoice.invoiceNumber,
      recordedByName: row.recordedByName,
      returnedAmount: fromCents(sumCents(returns.map((r: any) => r.amount))),
      receivedAt: iso(row.payment.receivedAt),
      createdAt: iso(row.payment.createdAt),
      returns: returns.map((ret: any) => ({
        ...ret,
        amount: fromCents(toCents(ret.amount)),
        occurredAt: iso(ret.occurredAt),
        createdAt: iso(ret.createdAt)
      }))
    };
  }

  static async recordReturn(paymentId: string, input: RecordReturnInput, actorId: string) {
    return db.transaction(async (tx) => {
      return this.withIdempotency(
        tx,
        actorId,
        input.idempotencyKey,
        `${input.kind}.record`,
        {
          paymentId,
          kind: input.kind,
          amount: input.amount,
          reason: input.reason,
          method: input.method,
          externalReference: input.externalReference ?? null,
          occurredAt: input.occurredAt ?? null
        },
        async () => {
          const [paymentRef] = await tx
            .select({ invoiceId: payments.invoiceId })
            .from(payments)
            .where(eq(payments.id, paymentId))
            .limit(1);
          if (!paymentRef) throw new HttpError(404, 'Payment not found');

          const invoice = await this.lockInvoice(tx, paymentRef.invoiceId);
          this.assertIssued(invoice);

          await this.assertFinancialPermission(
            tx,
            actorId,
            input.kind === 'refund' ? 'refund' : 'payment_reverse'
          );

          const [payment] = await tx
            .select()
            .from(payments)
            .where(eq(payments.id, paymentId))
            .for('update')
            .limit(1);
          if (!payment) throw new HttpError(404, 'Payment not found');

          const existingReturns = await tx
            .select({ amount: paymentReturns.amount })
            .from(paymentReturns)
            .where(eq(paymentReturns.paymentId, paymentId));
          const unreturned = toCents(payment.amount) - sumCents(existingReturns.map((r: any) => r.amount));

          const amount = toCents(input.amount);
          if (amount > unreturned) {
            throw new HttpError(400, `Return exceeds the unreturned amount of ${fromCents(unreturned)}`);
          }

          if (input.kind === 'refund') {
            const before = await this.computeBalances(tx, invoice);
            if (amount > before.refundDue) {
              throw new HttpError(400, `Refund exceeds the refund due of ${fromCents(before.refundDue)}`);
            }
          }

          this.assertNotFuture(input.occurredAt, 'Return time');
          const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();

          const [ret] = await tx
            .insert(paymentReturns)
            .values({
              paymentId,
              kind: input.kind,
              amount: fromCents(amount),
              reason: input.reason,
              method: input.method,
              externalReference: input.externalReference ?? null,
              occurredAt,
              recordedBy: actorId
            })
            .returning();

          const after = await this.computeBalances(tx, invoice);
          const receiptNumber = await this.nextCounter(tx, 'receipt', 'RCT');

          const [profile] = await tx.select().from(labProfiles).limit(1);
          const [actor] = await tx.select().from(staffMembers).where(eq(staffMembers.id, actorId)).limit(1);

          const [receipt] = await tx
            .insert(receipts)
            .values({
              receiptNumber,
              returnId: ret.id,
              contentSnapshot: {
                schemaVersion: 1,
                kind: input.kind,
                lab: invoice.labSnapshot || (profile ? this.labSnapshot(profile) : {}),
                patient: invoice.patientSnapshot,
                invoiceNumber: invoice.invoiceNumber,
                receiptNumber,
                amount: fromCents(amount),
                currencyCode: invoice.currencyCode,
                method: input.method,
                externalReference: input.externalReference ?? null,
                eventTime: occurredAt.toISOString(),
                recordedBy: { id: actorId, fullName: actor?.fullName ?? 'Staff' },
                reason: input.reason,
                originalPaymentId: paymentId,
                balanceAtIssuance: {
                  adjustedTotal: fromCents(after.adjustedTotal),
                  netPaid: fromCents(after.netPaid),
                  outstanding: fromCents(after.outstanding),
                  refundDue: fromCents(after.refundDue)
                }
              },
              issuedBy: actorId
            })
            .returning();

          await tx.insert(auditLogs).values({
            staffId: actorId,
            action: input.kind === 'refund' ? 'RECORD_REFUND' : 'RECORD_PAYMENT_REVERSAL',
            entityType: 'payment_return',
            entityId: ret.id,
            details: {
              invoiceId: invoice.id,
              invoiceNumber: invoice.invoiceNumber,
              paymentId,
              receiptNumber,
              amount: fromCents(amount),
              reason: input.reason,
              outstandingAfter: fromCents(after.outstanding),
              refundDueAfter: fromCents(after.refundDue)
            }
          });

          return {
            resourceType: 'receipt',
            resourceId: receipt.id,
            response: await this.getReceiptDetail(receipt.id, tx)
          };
        },
        async (_resourceType, resourceId) => this.getReceiptDetail(resourceId, tx)
      );
    });
  }

  static async listReturns(paymentId: string) {
    const rows = await db
      .select({
        ret: paymentReturns,
        recordedByName: staffMembers.fullName,
        receiptNumber: receipts.receiptNumber
      })
      .from(paymentReturns)
      .leftJoin(staffMembers, eq(paymentReturns.recordedBy, staffMembers.id))
      .leftJoin(receipts, eq(receipts.returnId, paymentReturns.id))
      .where(eq(paymentReturns.paymentId, paymentId))
      .orderBy(asc(paymentReturns.occurredAt), asc(paymentReturns.id));

    return rows.map((row: any) => ({
      ...row.ret,
      amount: fromCents(toCents(row.ret.amount)),
      recordedByName: row.recordedByName,
      receiptNumber: row.receiptNumber,
      occurredAt: iso(row.ret.occurredAt),
      createdAt: iso(row.ret.createdAt)
    }));
  }

  // -----------------------------------------------------------------------
  // Adjustments and voiding
  // -----------------------------------------------------------------------

  static async createAdjustment(invoiceId: string, input: CreateAdjustmentInput, actorId: string) {
    return db.transaction(async (tx) => {
      return this.withIdempotency(
        tx,
        actorId,
        input.idempotencyKey,
        'adjustment.create',
        { invoiceId, kind: input.kind, amount: input.amount, reason: input.reason },
        async () => {
          const invoice = await this.lockInvoice(tx, invoiceId);
          this.assertIssued(invoice);
          await this.assertFinancialPermission(tx, actorId, 'invoice_adjust');

          const before = await this.computeBalances(tx, invoice);
          const amount = toCents(input.amount);
          const after = input.kind === 'debit' ? before.adjustedTotal + amount : before.adjustedTotal - amount;
          if (after < 0n) {
            throw new HttpError(400, 'Credit adjustment would make the adjusted invoice total negative');
          }

          const [adjustment] = await tx
            .insert(invoiceAdjustments)
            .values({
              invoiceId,
              kind: input.kind,
              amount: fromCents(amount),
              reason: input.reason,
              recordedBy: actorId
            })
            .returning();

          await tx.insert(auditLogs).values({
            staffId: actorId,
            action: 'CREATE_INVOICE_ADJUSTMENT',
            entityType: 'invoice_adjustment',
            entityId: adjustment.id,
            details: {
              invoiceId,
              invoiceNumber: invoice.invoiceNumber,
              kind: input.kind,
              amount: fromCents(amount),
              reason: input.reason,
              adjustedTotalBefore: fromCents(before.adjustedTotal),
              adjustedTotalAfter: fromCents(after)
            }
          });

          return {
            resourceType: 'invoice',
            resourceId: invoiceId,
            response: await this.getInvoiceDetail(invoiceId, tx)
          };
        },
        async (_resourceType, resourceId) => this.getInvoiceDetail(resourceId, tx)
      );
    });
  }

  static async reverseAdjustment(
    invoiceId: string,
    adjustmentId: string,
    input: ReverseAdjustmentInput,
    actorId: string
  ) {
    return db.transaction(async (tx) => {
      return this.withIdempotency(
        tx,
        actorId,
        input.idempotencyKey,
        'adjustment.reverse',
        { invoiceId, adjustmentId, reason: input.reason },
        async () => {
          const invoice = await this.lockInvoice(tx, invoiceId);
          this.assertIssued(invoice);
          await this.assertFinancialPermission(tx, actorId, 'invoice_adjust');

          const [original] = await tx
            .select()
            .from(invoiceAdjustments)
            .where(and(eq(invoiceAdjustments.id, adjustmentId), eq(invoiceAdjustments.invoiceId, invoiceId)))
            .for('update')
            .limit(1);
          if (!original) throw new HttpError(404, 'Adjustment not found on this invoice');
          if (original.reversesAdjustmentId) {
            throw new HttpError(400, 'A reversal adjustment cannot itself be reversed');
          }

          const [alreadyReversed] = await tx
            .select({ id: invoiceAdjustments.id })
            .from(invoiceAdjustments)
            .where(eq(invoiceAdjustments.reversesAdjustmentId, adjustmentId))
            .limit(1);
          if (alreadyReversed) throw new HttpError(409, 'This adjustment has already been reversed');

          const before = await this.computeBalances(tx, invoice);
          const oppositeKind = original.kind === 'debit' ? 'credit' : 'debit';
          const amount = toCents(original.amount);
          const after = oppositeKind === 'debit' ? before.adjustedTotal + amount : before.adjustedTotal - amount;
          if (after < 0n) {
            throw new HttpError(400, 'Reversing this adjustment would make the adjusted invoice total negative');
          }

          const [reversal] = await tx
            .insert(invoiceAdjustments)
            .values({
              invoiceId,
              kind: oppositeKind,
              amount: fromCents(amount),
              reason: input.reason,
              recordedBy: actorId,
              reversesAdjustmentId: adjustmentId
            })
            .returning();

          await tx.insert(auditLogs).values({
            staffId: actorId,
            action: 'REVERSE_INVOICE_ADJUSTMENT',
            entityType: 'invoice_adjustment',
            entityId: reversal.id,
            details: {
              invoiceId,
              invoiceNumber: invoice.invoiceNumber,
              reversesAdjustmentId: adjustmentId,
              kind: oppositeKind,
              amount: fromCents(amount),
              reason: input.reason
            }
          });

          return {
            resourceType: 'invoice',
            resourceId: invoiceId,
            response: await this.getInvoiceDetail(invoiceId, tx)
          };
        },
        async (_resourceType, resourceId) => this.getInvoiceDetail(resourceId, tx)
      );
    });
  }

  static async voidInvoice(invoiceId: string, input: VoidInvoiceInput, actorId: string) {
    return db.transaction(async (tx) => {
      return this.withIdempotency(
        tx,
        actorId,
        input.idempotencyKey,
        'invoice.void',
        { invoiceId, reason: input.reason },
        async () => {
          const invoice = await this.lockInvoice(tx, invoiceId);
          if (invoice.status === 'void') throw new HttpError(409, 'Invoice is already void');
          await this.assertFinancialPermission(tx, actorId, 'invoice_adjust');

          const [paymentCount] = await tx
            .select({ id: payments.id })
            .from(payments)
            .where(eq(payments.invoiceId, invoiceId))
            .limit(1);
          const [adjustmentCount] = await tx
            .select({ id: invoiceAdjustments.id })
            .from(invoiceAdjustments)
            .where(eq(invoiceAdjustments.invoiceId, invoiceId))
            .limit(1);
          if (paymentCount || adjustmentCount) {
            throw new HttpError(409, 'An invoice with payments or adjustments cannot be voided');
          }

          await tx
            .update(invoices)
            .set({
              status: 'void',
              voidedAt: new Date(),
              voidedBy: actorId,
              voidReason: input.reason,
              updatedAt: new Date()
            })
            .where(eq(invoices.id, invoiceId));

          await tx.insert(auditLogs).values({
            staffId: actorId,
            action: 'VOID_INVOICE',
            entityType: 'invoice',
            entityId: invoiceId,
            details: {
              invoiceNumber: invoice.invoiceNumber,
              reason: input.reason
            }
          });

          return {
            resourceType: 'invoice',
            resourceId: invoiceId,
            response: await this.getInvoiceDetail(invoiceId, tx)
          };
        },
        async (_resourceType, resourceId) => this.getInvoiceDetail(resourceId, tx)
      );
    });
  }

  // -----------------------------------------------------------------------
  // Receipts
  // -----------------------------------------------------------------------

  static async getReceiptDetail(receiptId: string, tx: Tx = db) {
    const [row] = await tx
      .select({
        receipt: receipts,
        issuedByName: staffMembers.fullName
      })
      .from(receipts)
      .leftJoin(staffMembers, eq(receipts.issuedBy, staffMembers.id))
      .where(eq(receipts.id, receiptId))
      .limit(1);
    if (!row) throw new HttpError(404, 'Receipt not found');

    const payment = row.receipt.paymentId
      ? (await tx.select().from(payments).where(eq(payments.id, row.receipt.paymentId)).limit(1))[0]
      : null;
    const ret = row.receipt.returnId
      ? (await tx.select().from(paymentReturns).where(eq(paymentReturns.id, row.receipt.returnId)).limit(1))[0]
      : null;

    return {
      ...row.receipt,
      issuedByName: row.issuedByName,
      createdAt: iso(row.receipt.createdAt),
      payment: payment
        ? {
            ...payment,
            amount: fromCents(toCents(payment.amount)),
            receivedAt: iso(payment.receivedAt),
            createdAt: iso(payment.createdAt)
          }
        : null,
      return: ret
        ? {
            ...ret,
            amount: fromCents(toCents(ret.amount)),
            occurredAt: iso(ret.occurredAt),
            createdAt: iso(ret.createdAt)
          }
        : null
    };
  }

  static async listReceipts(page: number, limit: number, query?: string) {
    const conditions: any[] = [];
    if (query) {
      conditions.push(ilike(receipts.receiptNumber, `%${query}%`));
    }
    const rows = await db
      .select({
        receipt: receipts,
        issuedByName: staffMembers.fullName
      })
      .from(receipts)
      .leftJoin(staffMembers, eq(receipts.issuedBy, staffMembers.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(receipts.createdAt), desc(receipts.id))
      .limit(limit)
      .offset((page - 1) * limit);

    return {
      items: rows.map((row: any) => ({
        ...row.receipt,
        issuedByName: row.issuedByName,
        createdAt: iso(row.receipt.createdAt)
      })),
      page,
      limit
    };
  }

  // -----------------------------------------------------------------------
  // Financial permission grants
  // -----------------------------------------------------------------------

  static async listEligibleStaff() {
    const rows = await db
      .select({
        id: staffMembers.id,
        username: staffMembers.username,
        fullName: staffMembers.fullName,
        isActive: staffMembers.isActive
      })
      .from(staffMembers)
      .orderBy(asc(staffMembers.fullName));

    const grants = await this.listGrants();
    return rows.map((staff) => ({
      ...staff,
      financialPermissions: grants
        .filter((grant: any) => grant.staffId === staff.id)
        .map((grant: any) => grant.permission)
    }));
  }

  static async listGrants(staffId?: string) {    const base = db
      .select({
        id: staffPermissions.id,
        staffId: staffPermissions.staffId,
        staffName: staffMembers.fullName,
        permission: staffPermissions.permission,
        grantedBy: staffPermissions.grantedBy,
        createdAt: staffPermissions.createdAt
      })
      .from(staffPermissions)
      .innerJoin(staffMembers, eq(staffPermissions.staffId, staffMembers.id));

    const rows = staffId
      ? await base.where(eq(staffPermissions.staffId, staffId)).orderBy(asc(staffPermissions.createdAt))
      : await base.orderBy(asc(staffPermissions.createdAt));

    return rows.map((row: any) => ({ ...row, createdAt: iso(row.createdAt) }));
  }

  static async grantPermission(input: GrantFinancialPermissionInput, actorId: string) {
    const [staff] = await db
      .select({ id: staffMembers.id, fullName: staffMembers.fullName })
      .from(staffMembers)
      .where(eq(staffMembers.id, input.staffId))
      .limit(1);
    if (!staff) throw new HttpError(404, 'Staff member not found');

    await db.transaction(async (tx) => {
      await tx
        .insert(staffPermissions)
        .values({
          staffId: input.staffId,
          permission: input.permission,
          grantedBy: actorId
        })
        .onConflictDoNothing();

      // Financial grants are carried inside the session token, so existing
      // sessions must be reissued after a change.
      await tx
        .update(staffMembers)
        .set({ tokenVersion: sql`${staffMembers.tokenVersion} + 1` })
        .where(eq(staffMembers.id, input.staffId));

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'GRANT_FINANCIAL_PERMISSION',
        entityType: 'staff_permission',
        entityId: input.staffId,
        details: { targetStaffId: input.staffId, targetStaffName: staff.fullName, permission: input.permission }
      });
    });

    const grants = await this.listGrants(input.staffId);
    return grants.find((grant) => grant.permission === input.permission) || grants[0];
  }

  static async revokePermission(grantId: string, actorId: string) {
    const [grant] = await db
      .select()
      .from(staffPermissions)
      .where(eq(staffPermissions.id, grantId))
      .limit(1);
    if (!grant) throw new HttpError(404, 'Financial permission grant not found');

    await db.transaction(async (tx) => {
      await tx.delete(staffPermissions).where(eq(staffPermissions.id, grantId));
      await tx
        .update(staffMembers)
        .set({ tokenVersion: sql`${staffMembers.tokenVersion} + 1` })
        .where(eq(staffMembers.id, grant.staffId));

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'REVOKE_FINANCIAL_PERMISSION',
        entityType: 'staff_permission',
        entityId: grant.staffId,
        details: { targetStaffId: grant.staffId, permission: grant.permission }
      });
    });

    return { id: grantId, revoked: true };
  }
}
