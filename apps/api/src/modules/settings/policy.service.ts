import { db, labSettings, staffMembers, auditLogs } from '@lab/db';
import { eq, inArray, sql } from 'drizzle-orm';
import { ConfirmLabPolicy, LabPolicy, UpdateLabPolicy } from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';
import { env } from '../../config/env.js';

type LabSettingsRow = typeof labSettings.$inferSelect;

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

async function loadStaffNames(ids: Array<string | null | undefined>) {
  const unique = Array.from(new Set(ids.filter(Boolean) as string[]));
  if (unique.length === 0) return new Map<string, string>();
  const rows = await db
    .select({ id: staffMembers.id, fullName: staffMembers.fullName })
    .from(staffMembers)
    .where(inArray(staffMembers.id, unique));
  return new Map(rows.map((row) => [row.id, row.fullName]));
}

async function toPolicyDto(row: LabSettingsRow): Promise<LabPolicy> {
  const names = await loadStaffNames([row.policiesConfirmedBy, row.updatedBy]);
  return {
    allowSelfReview: row.allowSelfReview,
    allowPartialReports: row.allowPartialReports,
    requireFullPaymentForDelivery: row.requireFullPaymentForDelivery,
    policiesConfirmedAt: iso(row.policiesConfirmedAt),
    policiesConfirmedBy: row.policiesConfirmedBy,
    policiesConfirmedByName: row.policiesConfirmedBy
      ? names.get(row.policiesConfirmedBy) || 'Staff'
      : null,
    rowVersion: row.rowVersion,
    updatedAt: iso(row.updatedAt) as string,
    updatedByName: row.updatedBy ? names.get(row.updatedBy) || 'Staff' : null
  };
}

export class PolicyService {
  /** Effective runtime policy. Falls back to the deployment defaults only if the row is missing. */
  static async getPolicy(): Promise<LabSettingsRow> {
    const [existing] = await db.select().from(labSettings).limit(1);
    if (existing) return existing;

    const [created] = await db
      .insert(labSettings)
      .values({
        allowSelfReview: env.ALLOW_SELF_REVIEW,
        allowPartialReports: env.ALLOW_PARTIAL_RELEASE,
        requireFullPaymentForDelivery: false
      })
      .returning();
    return created;
  }

  static async getPolicyDto(): Promise<LabPolicy> {
    return toPolicyDto(await this.getPolicy());
  }

  static async updatePolicy(input: UpdateLabPolicy, actorId: string): Promise<LabPolicy> {
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(labSettings).for('update').limit(1);
      if (!row) throw new HttpError(500, 'Lab policy settings are not initialized');

      if (row.rowVersion !== input.expectedRowVersion) {
        throw new HttpError(
          409,
          'These policy settings changed since you loaded them. Reload and try again.'
        );
      }

      const now = new Date();
      const reconfirm = input.reconfirm === true;
      const [next] = await tx
        .update(labSettings)
        .set({
          allowSelfReview: input.allowSelfReview ?? row.allowSelfReview,
          allowPartialReports: input.allowPartialReports ?? row.allowPartialReports,
          requireFullPaymentForDelivery:
            input.requireFullPaymentForDelivery ?? row.requireFullPaymentForDelivery,
          policiesConfirmedAt: reconfirm ? now : null,
          policiesConfirmedBy: reconfirm ? actorId : null,
          rowVersion: row.rowVersion + 1,
          updatedBy: actorId,
          updatedAt: now
        })
        .where(eq(labSettings.id, row.id))
        .returning();

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'settings.policies.update',
        entityType: 'lab_settings',
        entityId: row.id,
        outcome: 'success',
        details: {
          reason: input.reason,
          reconfirmed: reconfirm,
          before: {
            allowSelfReview: row.allowSelfReview,
            allowPartialReports: row.allowPartialReports,
            requireFullPaymentForDelivery: row.requireFullPaymentForDelivery
          },
          after: {
            allowSelfReview: next.allowSelfReview,
            allowPartialReports: next.allowPartialReports,
            requireFullPaymentForDelivery: next.requireFullPaymentForDelivery
          }
        }
      });

      return next;
    });

    return toPolicyDto(updated);
  }

  static async confirmPolicy(input: ConfirmLabPolicy, actorId: string): Promise<LabPolicy> {
    const confirmed = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(labSettings).for('update').limit(1);
      if (!row) throw new HttpError(500, 'Lab policy settings are not initialized');

      if (row.rowVersion !== input.expectedRowVersion) {
        throw new HttpError(
          409,
          'These policy settings changed since you loaded them. Reload and try again.'
        );
      }

      const now = new Date();
      const [next] = await tx
        .update(labSettings)
        .set({
          policiesConfirmedAt: now,
          policiesConfirmedBy: actorId,
          rowVersion: row.rowVersion + 1,
          updatedBy: actorId,
          updatedAt: now
        })
        .where(eq(labSettings.id, row.id))
        .returning();

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'settings.policies.confirm',
        entityType: 'lab_settings',
        entityId: row.id,
        outcome: 'success',
        details: {
          note: input.note || null,
          policy: {
            allowSelfReview: row.allowSelfReview,
            allowPartialReports: row.allowPartialReports,
            requireFullPaymentForDelivery: row.requireFullPaymentForDelivery
          }
        }
      });

      return next;
    });

    return toPolicyDto(confirmed);
  }

  /**
   * Outstanding balance for an order's issued invoice, computed from source
   * records with exact numeric arithmetic in PostgreSQL.
   */
  static async getOrderOutstanding(orderId: string): Promise<{ outstanding: string; unpaid: boolean }> {
    const result: any = await db.execute(sql`
      SELECT
        (i.total
          + COALESCE((
              SELECT SUM(CASE WHEN a.kind = 'debit' THEN a.amount ELSE -a.amount END)
              FROM invoice_adjustments a WHERE a.invoice_id = i.id
            ), 0)
          - COALESCE((
              SELECT SUM(p.amount) FROM payments p WHERE p.invoice_id = i.id
            ), 0)
          + COALESCE((
              SELECT SUM(pr.amount)
              FROM payment_returns pr
              JOIN payments p ON p.id = pr.payment_id
              WHERE p.invoice_id = i.id
            ), 0)
        ) AS outstanding
      FROM invoices i
      WHERE i.order_id = ${orderId}::uuid AND i.status = 'issued'
      LIMIT 1
    `);

    const row = result?.rows?.[0];
    if (!row) return { outstanding: '0.00', unpaid: false };
    const value = String(row.outstanding ?? '0');
    return { outstanding: value, unpaid: Number(value) > 0 };
  }
}
