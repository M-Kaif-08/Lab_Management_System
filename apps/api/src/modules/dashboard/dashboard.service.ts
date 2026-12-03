import { db, labProfiles } from '@lab/db';
import { sql } from 'drizzle-orm';
import { resolveLocalDay } from '../../lib/time.js';

function money(value: unknown): string {
  const number = Number(value ?? 0);
  return (Number.isFinite(number) ? number : 0).toFixed(2);
}

function count(value: unknown): number {
  return Number(value ?? 0);
}

async function labTimeZone(): Promise<string> {
  const [profile] = await db
    .select({ timezone: labProfiles.timezone })
    .from(labProfiles)
    .limit(1);
  return profile?.timezone || 'Asia/Karachi';
}

export class DashboardService {
  static async getDashboard(dateKey: string | undefined, includeFinancial: boolean) {
    const timeZone = await labTimeZone();
    const range = resolveLocalDay(dateKey, timeZone);

    const [workQueueResult, activityResult, recentOrdersResult]: any[] = await Promise.all([
      db.execute(sql`
        SELECT
          (SELECT COUNT(*) FROM samples s
             JOIN orders o ON o.id = s.order_id
             WHERE s.status = 'pending' AND o.status <> 'cancelled') AS pending_collection,
          (SELECT COUNT(*) FROM samples s
             JOIN orders o ON o.id = s.order_id
             WHERE s.status IN ('collected', 'received', 'processing')
               AND o.status <> 'cancelled') AS received_work,
          (SELECT COUNT(*) FROM result_sets rs
             JOIN order_items oi ON oi.id = rs.order_item_id
             JOIN orders o ON o.id = oi.order_id
             WHERE rs.state = 'submitted' AND o.status <> 'cancelled') AS submitted_for_review,
          (SELECT COUNT(*) FROM (
             SELECT DISTINCT ON (rs.order_item_id) rs.id, rs.order_item_id
             FROM result_sets rs
             WHERE rs.state = 'approved'
             ORDER BY rs.order_item_id, rs.revision DESC
           ) latest
           JOIN order_items oi ON oi.id = latest.order_item_id
           JOIN orders o ON o.id = oi.order_id
           WHERE o.status <> 'cancelled'
             AND NOT EXISTS (
               SELECT 1 FROM report_results rr WHERE rr.result_set_id = latest.id
             )) AS approved_awaiting_release
      `),
      db.execute(sql`
        SELECT
          (SELECT COUNT(*) FROM orders
             WHERE created_at >= ${range.start} AND created_at < ${range.end}) AS orders_created,
          (SELECT COUNT(*) FROM patients
             WHERE created_at >= ${range.start} AND created_at < ${range.end}) AS patients_registered,
          (SELECT COUNT(*) FROM samples
             WHERE collected_at >= ${range.start} AND collected_at < ${range.end}) AS samples_collected,
          (SELECT COUNT(*) FROM result_sets
             WHERE submitted_at >= ${range.start} AND submitted_at < ${range.end}) AS results_submitted,
          (SELECT COUNT(*) FROM report_versions
             WHERE state = 'released'
               AND released_at >= ${range.start} AND released_at < ${range.end}) AS reports_released
      `),
      db.execute(sql`
        SELECT o.id, o.order_number, o.status, o.total_amount, o.created_at,
               p.full_name AS patient_name, p.mrn AS patient_mrn
        FROM orders o
        JOIN patients p ON p.id = o.patient_id
        WHERE o.created_at >= ${range.start} AND o.created_at < ${range.end}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT 8
      `)
    ]);

    const queue = workQueueResult?.rows?.[0] || {};
    const activity = activityResult?.rows?.[0] || {};

    const response: any = {
      date: range.date,
      timeZone: range.timeZone,
      workQueue: {
        pendingCollection: count(queue.pending_collection),
        receivedWork: count(queue.received_work),
        submittedForReview: count(queue.submitted_for_review),
        approvedAwaitingRelease: count(queue.approved_awaiting_release)
      },
      activity: {
        ordersCreated: count(activity.orders_created),
        patientsRegistered: count(activity.patients_registered),
        samplesCollected: count(activity.samples_collected),
        resultsSubmitted: count(activity.results_submitted),
        reportsReleased: count(activity.reports_released)
      },
      recentOrders: (recentOrdersResult?.rows || []).map((row: any) => ({
        id: row.id,
        orderNumber: row.order_number,
        status: row.status,
        totalAmount: money(row.total_amount),
        patientName: row.patient_name,
        patientMrn: row.patient_mrn,
        createdAt: new Date(row.created_at).toISOString()
      }))
    };

    if (includeFinancial) {
      const [collectionsResult, outstandingResult, topOutstandingResult]: any[] =
        await Promise.all([
          db.execute(sql`
            SELECT
              (SELECT COALESCE(SUM(amount), 0) FROM payments
                 WHERE received_at >= ${range.start} AND received_at < ${range.end}) AS payments,
              (SELECT COALESCE(SUM(amount), 0) FROM payment_returns
                 WHERE occurred_at >= ${range.start} AND occurred_at < ${range.end}) AS returns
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
                (i.total
                  + COALESCE(adj.amount, 0)) AS adjusted_total,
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
            LIMIT 10
          `)
        ]);

      const collection = collectionsResult?.rows?.[0] || {};
      const payments = money(collection.payments);
      const returns = money(collection.returns);
      const outstanding = outstandingResult?.rows?.[0] || {};

      response.financial = {
        paymentsToday: payments,
        returnsToday: returns,
        netToday: money(Number(payments) - Number(returns)),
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

    return response;
  }
}
