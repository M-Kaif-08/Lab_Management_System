import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  numeric,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  check,
  customType,
  type AnyPgColumn
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { orders, orderItems } from './orders.js';
import { staffMembers } from './staff.js';

/** Raw bytea column used for canonical request hashes. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  }
});

/**
 * Per-staff financial grants. These are additive to fixed role permissions and
 * deliberately never grant clinical approval.
 */
export const staffPermissions = pgTable(
  'staff_permissions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    staffId: uuid('staff_id')
      .notNull()
      .references(() => staffMembers.id, { onDelete: 'cascade' }),
    permission: varchar('permission', { length: 30 }).notNull(),
    grantedBy: uuid('granted_by')
      .notNull()
      .references(() => staffMembers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    staffPermissionUnique: uniqueIndex('uq_staff_permissions_staff_permission').on(t.staffId, t.permission),
    staffIdx: index('idx_staff_permissions_staff').on(t.staffId)
  })
);

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceNumber: varchar('invoice_number', { length: 40 }).notNull().unique(),
    orderId: uuid('order_id')
      .notNull()
      .unique()
      .references(() => orders.id),
    currencyCode: varchar('currency_code', { length: 3 }).notNull(),
    patientSnapshot: jsonb('patient_snapshot').notNull(),
    labSnapshot: jsonb('lab_snapshot').notNull(),
    status: varchar('status', { length: 20 }).notNull().default('issued'), // issued | void
    issuedAt: timestamp('issued_at', { withTimezone: true }).notNull().defaultNow(),
    issuedBy: uuid('issued_by')
      .notNull()
      .references(() => staffMembers.id),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
    discountTotal: numeric('discount_total', { precision: 14, scale: 2 }).notNull().default('0'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    voidedAt: timestamp('voided_at', { withTimezone: true }),
    voidedBy: uuid('voided_by').references(() => staffMembers.id),
    voidReason: text('void_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    statusCheck: check(
      'chk_invoices_status',
      sql`${t.status} IN ('issued', 'void') AND (${t.status} = 'issued' OR (${t.voidedAt} IS NOT NULL AND ${t.voidedBy} IS NOT NULL AND ${t.voidReason} IS NOT NULL))`
    ),
    issuedAtIdx: index('idx_invoices_issued_at').on(t.issuedAt, t.id)
  })
);

export const invoiceItems = pgTable(
  'invoice_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    orderItemId: uuid('order_item_id')
      .notNull()
      .unique()
      .references(() => orderItems.id),
    position: integer('position').notNull(),
    description: text('description').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', { precision: 14, scale: 2 }).notNull().default('0'),
    discountReason: text('discount_reason'),
    lineTotal: numeric('line_total', { precision: 14, scale: 2 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    invoicePositionUnique: uniqueIndex('uq_invoice_items_invoice_position').on(t.invoiceId, t.position),
    discountCheck: check(
      'chk_invoice_items_discount',
      sql`${t.discountAmount} >= 0 AND ${t.discountAmount} <= ${t.unitPrice} AND ${t.lineTotal} = ${t.unitPrice} - ${t.discountAmount} AND (${t.discountAmount} = 0 OR ${t.discountReason} IS NOT NULL)`
    )
  })
);

export const invoiceAdjustments = pgTable(
  'invoice_adjustments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    kind: varchar('kind', { length: 10 }).notNull(), // debit | credit
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => staffMembers.id),
    reversesAdjustmentId: uuid('reverses_adjustment_id')
      .unique()
      .references((): AnyPgColumn => invoiceAdjustments.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    kindCheck: check('chk_invoice_adjustments_kind', sql`${t.kind} IN ('debit', 'credit') AND ${t.amount} > 0`),
    invoiceIdx: index('idx_invoice_adjustments_invoice').on(t.invoiceId, t.createdAt, t.id)
  })
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    invoiceId: uuid('invoice_id')
      .notNull()
      .references(() => invoices.id),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    method: varchar('method', { length: 20 }).notNull(),
    externalReference: varchar('external_reference', { length: 200 }),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => staffMembers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    amountCheck: check(
      'chk_payments_amount_method',
      sql`${t.amount} > 0 AND ${t.method} IN ('cash', 'bank_transfer', 'card', 'other')`
    ),
    invoiceIdx: index('idx_payments_invoice').on(t.invoiceId, t.receivedAt, t.id),
    receivedIdx: index('idx_payments_received').on(t.receivedAt, t.id)
  })
);

export const paymentReturns = pgTable(
  'payment_returns',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    paymentId: uuid('payment_id')
      .notNull()
      .references(() => payments.id),
    kind: varchar('kind', { length: 20 }).notNull(), // refund | reversal
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    method: varchar('method', { length: 20 }).notNull(),
    externalReference: varchar('external_reference', { length: 200 }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => staffMembers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    kindCheck: check(
      'chk_payment_returns_kind',
      sql`${t.kind} IN ('refund', 'reversal') AND ${t.amount} > 0 AND ${t.method} IN ('cash', 'bank_transfer', 'card', 'other')`
    ),
    paymentIdx: index('idx_payment_returns_payment').on(t.paymentId, t.occurredAt, t.id),
    occurredIdx: index('idx_payment_returns_occurred').on(t.occurredAt, t.id)
  })
);

export const receipts = pgTable(
  'receipts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    receiptNumber: varchar('receipt_number', { length: 40 }).notNull().unique(),
    paymentId: uuid('payment_id')
      .unique()
      .references(() => payments.id),
    returnId: uuid('return_id')
      .unique()
      .references(() => paymentReturns.id),
    contentSnapshot: jsonb('content_snapshot').notNull(),
    issuedBy: uuid('issued_by')
      .notNull()
      .references(() => staffMembers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    transactionCheck: check(
      'chk_receipts_one_transaction',
      sql`((${t.paymentId} IS NOT NULL)::int + (${t.returnId} IS NOT NULL)::int) = 1`
    )
  })
);

export const idempotencyRecords = pgTable(
  'idempotency_records',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => staffMembers.id),
    requestKey: varchar('request_key', { length: 128 }).notNull(),
    operation: varchar('operation', { length: 100 }).notNull(),
    requestHash: bytea('request_hash').notNull(),
    resourceType: varchar('resource_type', { length: 100 }).notNull(),
    resourceId: uuid('resource_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    actorKeyUnique: uniqueIndex('uq_idempotency_actor_key').on(t.actorId, t.requestKey),
    resourceIdx: index('idx_idempotency_resource').on(t.resourceType, t.resourceId)
  })
);
