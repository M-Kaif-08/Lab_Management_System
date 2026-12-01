import { z } from 'zod';

/**
 * Money is transported as a decimal string with at most two fractional digits.
 * Keeping it as text avoids binary floating point drift between the API, the
 * database numeric columns and the UI.
 */
export const MoneySchema = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Amount must be a decimal with at most 2 fractional digits');
export type Money = z.infer<typeof MoneySchema>;

export const PositiveMoneySchema = MoneySchema.refine((value) => Number(value) > 0, {
  message: 'Amount must be greater than zero'
});

export const PaymentMethodEnum = z.enum(['cash', 'bank_transfer', 'card', 'other']);
export type PaymentMethod = z.infer<typeof PaymentMethodEnum>;

export const ReturnKindEnum = z.enum(['refund', 'reversal']);
export type ReturnKind = z.infer<typeof ReturnKindEnum>;

export const AdjustmentKindEnum = z.enum(['debit', 'credit']);
export type AdjustmentKind = z.infer<typeof AdjustmentKindEnum>;

export const InvoiceStatusEnum = z.enum(['issued', 'void']);
export type InvoiceStatus = z.infer<typeof InvoiceStatusEnum>;

export const FinancialPermissionEnum = z.enum([
  'discount',
  'invoice_adjust',
  'refund',
  'payment_reverse'
]);
export type FinancialPermission = z.infer<typeof FinancialPermissionEnum>;

export const IdempotencyKeySchema = z.string().trim().min(1).max(128);
export const ReasonSchema = z.string().trim().min(3).max(1000);
export const ExternalReferenceSchema = z.string().trim().max(200).optional().nullable();

const EventTimeSchema = z
  .string()
  .optional()
  .refine((value) => value === undefined || !Number.isNaN(Date.parse(value)), {
    message: 'Event time must be a valid date-time'
  });

// ---------------------------------------------------------------------------
// Invoice issuance
// ---------------------------------------------------------------------------

export const InvoiceLineDiscountSchema = z.object({
  orderItemId: z.string().uuid(),
  discountAmount: PositiveMoneySchema,
  discountReason: ReasonSchema
});
export type InvoiceLineDiscount = z.infer<typeof InvoiceLineDiscountSchema>;

export const IssueInvoiceSchema = z.object({
  orderId: z.string().uuid(),
  idempotencyKey: IdempotencyKeySchema,
  lineDiscounts: z.array(InvoiceLineDiscountSchema).default([])
});
export type IssueInvoiceInput = z.infer<typeof IssueInvoiceSchema>;

export const InvoiceSearchQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  query: z.string().trim().optional(),
  status: InvoiceStatusEnum.optional(),
  outstandingOnly: z
    .preprocess((value) => (typeof value === 'string' ? value === 'true' : value), z.boolean())
    .optional()
});
export type InvoiceSearchQuery = z.infer<typeof InvoiceSearchQuerySchema>;

// ---------------------------------------------------------------------------
// Payments, adjustments, returns and voiding
// ---------------------------------------------------------------------------

export const RecordPaymentSchema = z.object({
  invoiceId: z.string().uuid(),
  amount: PositiveMoneySchema,
  method: PaymentMethodEnum,
  externalReference: ExternalReferenceSchema,
  receivedAt: EventTimeSchema,
  idempotencyKey: IdempotencyKeySchema
});
export type RecordPaymentInput = z.infer<typeof RecordPaymentSchema>;

export const CreateAdjustmentSchema = z.object({
  kind: AdjustmentKindEnum,
  amount: PositiveMoneySchema,
  reason: ReasonSchema,
  idempotencyKey: IdempotencyKeySchema
});
export type CreateAdjustmentInput = z.infer<typeof CreateAdjustmentSchema>;

export const ReverseAdjustmentSchema = z.object({
  reason: ReasonSchema,
  idempotencyKey: IdempotencyKeySchema
});
export type ReverseAdjustmentInput = z.infer<typeof ReverseAdjustmentSchema>;

export const RecordReturnSchema = z.object({
  kind: ReturnKindEnum,
  amount: PositiveMoneySchema,
  reason: ReasonSchema,
  method: PaymentMethodEnum,
  externalReference: ExternalReferenceSchema,
  occurredAt: EventTimeSchema,
  idempotencyKey: IdempotencyKeySchema
});
export type RecordReturnInput = z.infer<typeof RecordReturnSchema>;

export const VoidInvoiceSchema = z.object({
  reason: ReasonSchema,
  idempotencyKey: IdempotencyKeySchema
});
export type VoidInvoiceInput = z.infer<typeof VoidInvoiceSchema>;

// ---------------------------------------------------------------------------
// Financial permission grants
// ---------------------------------------------------------------------------

export const GrantFinancialPermissionSchema = z.object({
  staffId: z.string().uuid(),
  permission: FinancialPermissionEnum
});
export type GrantFinancialPermissionInput = z.infer<typeof GrantFinancialPermissionSchema>;

export const FinancialPermissionGrantSchema = z.object({
  id: z.string().uuid(),
  staffId: z.string().uuid(),
  staffName: z.string().optional(),
  permission: FinancialPermissionEnum,
  grantedBy: z.string().uuid(),
  grantedByName: z.string().optional(),
  createdAt: z.string()
});
export type FinancialPermissionGrant = z.infer<typeof FinancialPermissionGrantSchema>;

// ---------------------------------------------------------------------------
// Response shapes (documentation / client convenience)
// ---------------------------------------------------------------------------

export const InvoiceItemSchema = z.object({
  id: z.string().uuid(),
  orderItemId: z.string().uuid(),
  position: z.number().int().min(0),
  description: z.string(),
  quantity: z.number().int(),
  unitPrice: MoneySchema,
  discountAmount: MoneySchema,
  discountReason: z.string().nullable().optional(),
  lineTotal: MoneySchema
});
export type InvoiceItem = z.infer<typeof InvoiceItemSchema>;

export const InvoiceSchema = z.object({
  id: z.string().uuid(),
  invoiceNumber: z.string(),
  orderId: z.string().uuid(),
  orderNumber: z.string().optional(),
  currencyCode: z.string(),
  status: InvoiceStatusEnum,
  issuedAt: z.string(),
  issuedBy: z.string().uuid(),
  issuedByName: z.string().optional(),
  patientSnapshot: z.record(z.any()),
  labSnapshot: z.record(z.any()),
  subtotal: MoneySchema,
  discountTotal: MoneySchema,
  total: MoneySchema,
  adjustedTotal: MoneySchema,
  netPaid: MoneySchema,
  outstanding: MoneySchema,
  refundDue: MoneySchema,
  voidedAt: z.string().nullable().optional(),
  voidReason: z.string().nullable().optional(),
  createdAt: z.string(),
  items: z.array(InvoiceItemSchema).optional()
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const ReceiptSchema = z.object({
  id: z.string().uuid(),
  receiptNumber: z.string(),
  paymentId: z.string().uuid().nullable().optional(),
  returnId: z.string().uuid().nullable().optional(),
  contentSnapshot: z.record(z.any()),
  issuedBy: z.string().uuid(),
  issuedByName: z.string().optional(),
  createdAt: z.string()
});
export type Receipt = z.infer<typeof ReceiptSchema>;
