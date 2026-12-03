import { db, labProfiles } from '@lab/db';
import { sql } from 'drizzle-orm';
import { resolveLocalRange } from '../../lib/time.js';

function money(value: unknown): string {
  const number = Number(value ?? 0);
  return (Number.isFinite(number) ? number : 0).toFixed(2);
}

function count(value: unknown): number {
  return Number(value ?? 0);
}

export class FinancialSummariesService {
  static async getSummaries(fromKey: string | undefined, toKey: string | undefined) {
    const [profile] = await db
      .select({ timezone: labProfiles.timezone })
      .from(labProfiles)
      .limit(1);
    const timeZone = profile?.timezone || 'Asia/Karachi';
    const range = resolveLocalRange(fromKey, toKey, timeZone);

    const [paymentsResult, capturedResult, returnsResult, methodsResult, outstandingResult, topOutstandingResult]: any[] =
      await Promise.all([
        db.execute(sql`
          SELECT to_char(received_at AT TIME ZONE ${range.timeZone}, 'YYYY-MM-DD') AS day,
                 SUM(amount) AS amount
          FROM payments
          WHERE received_at >= ${range.start} AND received_at < ${range.end}
          GROUP BY 1
        `),
        db.execute(sql`
          SELECT to_char(created_at AT TIME ZONE ${range.timeZone}, 'YYYY-MM-DD') AS day,
                 SUM(amount) AS amount
          FROM payments
          WHERE created_at >= ${range.start} AND created_at < ${range.end}
          GROUP BY 1
        `),
        db.execute(sql`
          SELECT to_char(occurred_at AT TIME ZONE ${range.timeZone}, 'YYYY-MM-DD') AS day,
                 kind, SUM(amount) AS amount
          FROM payment_returns
          WHERE occurred_at >= ${range.start} AND occurred_at < ${range.end}
          GROUP BY 1, 2
        `),
        db.execute(sql`
          SELECT method, SUM(amount) AS amount
          FROM payments
          WHERE received_at >= ${range.start} AND received_at < ${range.end}
          GROUP BY method
          ORDER BY method
        `),
        db.execute(sql`
          SELECT COUNT(*) AS count, COALESCE(SUM(outstanding), 0) AS total
          FROM (
            SELECT i.id,
              (i.total
                + COALESCE(adj.amount, 0)
                - COALESCE(pay.amount, 0)
                + COALESCE(ret.amount, 0)) AS outstanding
            FROM invoices i
            LEFT JOIN (
              SELECT invoice_id,
                SUM(CASE WHEN kind = 'debit' THEN amount ELSE -amount END) AS amount
              FROM invoice_adjustments GROUP BY invoice_id
            ) adj ON adj.invoice_id = i.id
            LEFT JOIN (
              SELECT invoice_id, SUM(amount) AS amount
              FROM payments GROUP BY invoice_id
            ) pay ON pay.invoice_id = i.id
            LEFT JOIN (
              SELECT p.invoice_id, SUM(pr.amount) AS amount
              FROM payment_returns pr
              JOIN payments p ON p.id = pr.payment_id
              GROUP BY p.invoice_id
            ) ret ON ret.invoice_id = i.id
            WHERE i.status = 'issued'
          ) balances
          WHERE outstanding > 0
        `),
        db.execute(sql`
          SELECT invoice_number, order_number, patient_name, adjusted_total, net_paid,
                 (adjusted_total - net_paid) AS outstanding
          FROM (
            SELECT i.invoice_number, o.order_number, p.full_name AS patient_name,
              (i.total + COALESCE(adj.amount, 0)) AS adjusted_total,
              (COALESCE(pay.amount, 0) - COALESCE(ret.amount, 0)) AS net_paid
            FROM invoices i
            JOIN orders o ON o.id = i.order_id
            JOIN patients p ON p.id = o.patient_id
            LEFT JOIN (
              SELECT invoice_id,
                SUM(CASE WHEN kind = 'debit' THEN amount ELSE -amount END) AS amount
              FROM invoice_adjustments GROUP BY invoice_id
            ) adj ON adj.invoice_id = i.id
            LEFT JOIN (
              SELECT invoice_id, SUM(amount) AS amount
              FROM payments GROUP BY invoice_id
            ) pay ON pay.invoice_id = i.id
            LEFT JOIN (
              SELECT p.invoice_id, SUM(pr.amount) AS amount
              FROM payment_returns pr
              JOIN payments p ON p.id = pr.payment_id
              GROUP BY p.invoice_id
            ) ret ON ret.invoice_id = i.id
            WHERE i.status = 'issued'
          ) balances
          WHERE adjusted_total > net_paid
          ORDER BY (adjusted_total - net_paid) DESC, invoice_number
          LIMIT 20
        `)
      ]);

    const dayMap = new Map<string, { date: string; payments: number; paymentsCaptured: number; refunds: number; reversals: number; net: number }>();
    for (const day of range.days) {
      dayMap.set(day, {
        date: day,
        payments: 0,
        paymentsCaptured: 0,
        refunds: 0,
        reversals: 0,
        net: 0
      });
    }

    for (const row of paymentsResult?.rows || []) {
      const day = dayMap.get(row.day);
      if (day) day.payments = Number(row.amount || 0);
    }
    for (const row of capturedResult?.rows || []) {
      const day = dayMap.get(row.day);
      if (day) day.paymentsCaptured = Number(row.amount || 0);
    }
    for (const row of returnsResult?.rows || []) {
      const day = dayMap.get(row.day);
      if (!day) continue;
      if (row.kind === 'refund') day.refunds = Number(row.amount || 0);
      if (row.kind === 'reversal') day.reversals = Number(row.amount || 0);
    }

    const collections = Array.from(dayMap.values()).map((day) => ({
      date: day.date,
      payments: money(day.payments),
      paymentsCaptured: money(day.paymentsCaptured),
      refunds: money(day.refunds),
      reversals: money(day.reversals),
      returns: money(day.refunds + day.reversals),
      net: money(day.payments - day.refunds - day.reversals)
    }));

    const totals = collections.reduce(
      (acc, day) => ({
        payments: acc.payments + Number(day.payments),
        paymentsCaptured: acc.paymentsCaptured + Number(day.paymentsCaptured),
        refunds: acc.refunds + Number(day.refunds),
        reversals: acc.reversals + Number(day.reversals),
        returns: acc.returns + Number(day.returns),
        net: acc.net + Number(day.net)
      }),
      { payments: 0, paymentsCaptured: 0, refunds: 0, reversals: 0, returns: 0, net: 0 }
    );

    const outstanding = outstandingResult?.rows?.[0] || {};

    return {
      from: range.from,
      to: range.to,
      timeZone: range.timeZone,
      collections,
      totals: {
        payments: money(totals.payments),
        paymentsCaptured: money(totals.paymentsCaptured),
        refunds: money(totals.refunds),
        reversals: money(totals.reversals),
        returns: money(totals.returns),
        net: money(totals.net)
      },
      byMethod: (methodsResult?.rows || []).map((row: any) => ({
        method: row.method,
        amount: money(row.amount)
      })),
      outstanding: {
        count: count(outstanding.count),
        total: money(outstanding.total)
      },
      topOutstanding: (topOutstandingResult?.rows || []).map((row: any) => ({
        invoiceNumber: row.invoice_number,
        orderNumber: row.order_number,
        patientName: row.patient_name,
        adjustedTotal: money(row.adjusted_total),
        netPaid: money(row.net_paid),
        outstanding: money(row.outstanding)
      }))
    };
  }
}
