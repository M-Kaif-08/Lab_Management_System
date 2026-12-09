import {
  db,
  orders,
  orderItems,
  patients,
  samples,
  resultSets,
  resultValues,
  resultSamples,
  reviewEvents,
  staffMembers,
  auditLogs
} from '@lab/db';
import { eq, desc, inArray, sql } from 'drizzle-orm';
import { ReviewDecisionInput, ReviewQueueQuery } from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';
import { ResultsService } from '../results/results.service.js';
import { PolicyService } from '../settings/policy.service.js';

const ELIGIBLE_SAMPLE_STATUSES = new Set(['received', 'processing', 'completed']);

export class ReviewsService {
  static async getQueue(query: ReviewQueueQuery) {
    const rows = await db
      .select({
        resultSetId: resultSets.id,
        orderItemId: resultSets.orderItemId,
        revision: resultSets.revision,
        amendmentOfId: resultSets.amendmentOfId,
        amendmentReason: resultSets.amendmentReason,
        state: resultSets.state,
        enteredBy: resultSets.enteredBy,
        submittedBy: resultSets.submittedBy,
        submittedAt: resultSets.submittedAt,
        technicianNotes: resultSets.technicianNotes,
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        patientSnapshot: orders.patientSnapshot,
        patientName: patients.fullName,
        patientMrn: patients.mrn,
        testCode: orderItems.testCode,
        testName: orderItems.testName,
        sampleType: orderItems.sampleType
      })
      .from(resultSets)
      .innerJoin(orderItems, eq(resultSets.orderItemId, orderItems.id))
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .orderBy(desc(resultSets.submittedAt), desc(resultSets.createdAt));

    const filteredByState = rows.filter((r) => {
      if (query.state === 'all') return r.state !== 'draft';
      return r.state === query.state;
    });

    const q = query.query?.trim().toLowerCase();
    const filtered = filteredByState.filter((r) => {
      if (!q) return true;
      const hay = [r.orderNumber, r.patientName, r.patientMrn, r.testCode || '', r.testName || ''].join(' ').toLowerCase();
      return hay.includes(q);
    });

    const total = filtered.length;
    const offset = (query.page - 1) * query.limit;
    const paged = filtered.slice(offset, offset + query.limit);

    if (paged.length === 0) {
      return { items: [], total, page: query.page, limit: query.limit };
    }

    const rsIds = paged.map((p) => p.resultSetId);
    const staffIds = Array.from(
      new Set(paged.flatMap((p) => [p.enteredBy, p.submittedBy].filter(Boolean) as string[]))
    );

    const staffList = staffIds.length > 0 ? await db.select().from(staffMembers).where(inArray(staffMembers.id, staffIds)) : [];
    const staffMap = new Map(staffList.map((s) => [s.id, s.fullName]));

    const values = await db.select().from(resultValues).where(inArray(resultValues.resultSetId, rsIds));
    const linkedSamples = await db
      .select({
        resultSetId: resultSamples.resultSetId,
        sampleId: samples.id,
        barcode: samples.barcode,
        status: samples.status
      })
      .from(resultSamples)
      .innerJoin(samples, eq(resultSamples.sampleId, samples.id))
      .where(inArray(resultSamples.resultSetId, rsIds));

    const reviews = await db
      .select({
        resultSetId: reviewEvents.resultSetId,
        reviewerId: reviewEvents.reviewerId,
        reviewerName: staffMembers.fullName,
        decision: reviewEvents.decision,
        reason: reviewEvents.reason,
        decidedAt: reviewEvents.decidedAt
      })
      .from(reviewEvents)
      .leftJoin(staffMembers, eq(reviewEvents.reviewerId, staffMembers.id))
      .where(inArray(reviewEvents.resultSetId, rsIds));

    const hydrated = paged.map((p) => {
      const rv = reviews.find((x) => x.resultSetId === p.resultSetId) || null;
      return {
        ...p,
        submittedAt: p.submittedAt ? p.submittedAt.toISOString() : null,
        enteredByName: staffMap.get(p.enteredBy) || 'Unknown',
        submittedByName: p.submittedBy ? staffMap.get(p.submittedBy) || 'Unknown' : null,
        values: values.filter((v) => v.resultSetId === p.resultSetId),
        samples: linkedSamples.filter((s) => s.resultSetId === p.resultSetId),
        review: rv ? { ...rv, decidedAt: rv.decidedAt.toISOString() } : null
      };
    });

    return {
      items: hydrated,
      total,
      page: query.page,
      limit: query.limit
    };
  }

  static async decide(
    resultSetId: string,
    data: ReviewDecisionInput,
    reviewerId: string,
    reviewerRoles: string[] = []
  ) {
    let createdReplacementDraftId: string | null = null;
    const policy = await PolicyService.getPolicy();
    // The lab administrator is a superuser and may always review their own
    // results. The self-review policy continues to apply to other staff.
    const isLabAdministrator = reviewerRoles.includes('lab_administrator');

    await db.transaction(async (tx) => {
      const [rs] = await tx.select().from(resultSets).where(eq(resultSets.id, resultSetId)).limit(1);
      if (!rs) throw new HttpError(404, 'Result set not found');

      const [itemRow] = await tx.select().from(orderItems).where(eq(orderItems.id, rs.orderItemId)).limit(1);
      if (!itemRow) throw new HttpError(404, 'Order item not found');

      // Global lock order: order -> order_item -> samples (UUID order) -> result_set
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${itemRow.orderId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM order_items WHERE id = ${itemRow.id}::uuid FOR UPDATE`);

      const linkedSampleRows = await tx.select().from(resultSamples).where(eq(resultSamples.resultSetId, rs.id));
      const sampleIds = linkedSampleRows.map((s) => s.sampleId).sort();
      if (sampleIds.length > 0) {
        await tx.execute(
          sql`SELECT id FROM samples WHERE id IN (${sql.join(sampleIds.map((id) => sql`${id}::uuid`), sql`, `)}) ORDER BY id FOR UPDATE`
        );
      }
      await tx.execute(sql`SELECT id FROM result_sets WHERE id = ${rs.id}::uuid FOR UPDATE`);

      const [lockedRs] = await tx.select().from(resultSets).where(eq(resultSets.id, rs.id)).limit(1);
      if (!lockedRs || lockedRs.state !== 'submitted') {
        throw new HttpError(409, `Only submitted result sets can be reviewed (current state: "${lockedRs?.state}")`);
      }

      const [existingDecision] = await tx
        .select()
        .from(reviewEvents)
        .where(eq(reviewEvents.resultSetId, lockedRs.id))
        .limit(1);
      if (existingDecision) {
        throw new HttpError(409, 'This result revision already has a review decision');
      }

      const isSelfReview = lockedRs.enteredBy === reviewerId || lockedRs.submittedBy === reviewerId;
      if (!policy.allowSelfReview && !isLabAdministrator && isSelfReview) {
        throw new HttpError(
          403,
          'Self-review is disabled: the staff member who entered or submitted results cannot approve or reject them'
        );
      }

      // Revalidate sample eligibility
      if (sampleIds.length === 0) {
        throw new HttpError(400, 'Result set has no linked specimen');
      }
      const sRows = await tx.select().from(samples).where(inArray(samples.id, sampleIds));
      for (const s of sRows) {
        if (!ELIGIBLE_SAMPLE_STATUSES.has(s.status)) {
          throw new HttpError(409, `Linked sample ${s.barcode} is in "${s.status}" status and cannot support review`);
        }
      }

      const now = new Date();
      await tx.insert(reviewEvents).values({
        resultSetId: lockedRs.id,
        reviewerId,
        decision: data.decision,
        reason: data.reason?.trim() || null,
        decidedAt: now
      });

      const targetState = data.decision === 'approve' ? 'approved' : 'rejected';
      await tx
        .update(resultSets)
        .set({
          state: targetState,
          rowVersion: Number(lockedRs.rowVersion) + 1,
          updatedAt: now
        })
        .where(eq(resultSets.id, lockedRs.id));

      if (data.decision === 'approve') {
        await tx
          .update(orderItems)
          .set({ status: 'completed' })
          .where(eq(orderItems.id, itemRow.id));
      } else {
        await tx
          .update(orderItems)
          .set({ status: 'rejected' })
          .where(eq(orderItems.id, itemRow.id));

        // Create a fresh editable draft copied from the rejected revision
        const [newDraft] = await tx
          .insert(resultSets)
          .values({
            orderItemId: itemRow.id,
            revision: lockedRs.revision + 1,
            previousRevisionId: lockedRs.id,
            amendmentOfId: lockedRs.amendmentOfId,
            state: 'draft',
            enteredBy: lockedRs.enteredBy,
            amendmentReason: lockedRs.amendmentReason,
            technicianNotes: lockedRs.technicianNotes
          })
          .returning();
        createdReplacementDraftId = newDraft.id;

        const prevVals = await tx.select().from(resultValues).where(eq(resultValues.resultSetId, lockedRs.id));
        for (const v of prevVals) {
          await tx.insert(resultValues).values({
            resultSetId: newDraft.id,
            orderParameterId: v.orderParameterId,
            parameterName: v.parameterName,
            resultType: v.resultType,
            numericValue: v.numericValue,
            textValue: v.textValue,
            choiceCode: v.choiceCode,
            comment: v.comment,
            unitSnapshot: v.unitSnapshot,
            appliedRange: v.appliedRange,
            rangeFlag: v.rangeFlag
          });
        }
        for (const sid of sampleIds) {
          await tx.insert(resultSamples).values({ resultSetId: newDraft.id, sampleId: sid });
        }
      }

      // Recompute operational order status from all non-cancelled items
      const allOrderItems = await tx.select().from(orderItems).where(eq(orderItems.orderId, itemRow.orderId));
      const activeItems = allOrderItems.filter((oi) => oi.status !== 'cancelled');
      if (activeItems.length > 0) {
        const activeIds = activeItems.map((oi) => oi.id);
        const approvedSets = await tx
          .select({ orderItemId: resultSets.orderItemId })
          .from(resultSets)
          .where(inArray(resultSets.orderItemId, activeIds));
        // Only count items with at least one approved revision
        const approvedRows = await tx
          .select({ orderItemId: resultSets.orderItemId, state: resultSets.state })
          .from(resultSets)
          .where(inArray(resultSets.orderItemId, activeIds));
        const approvedItemIds = new Set(approvedRows.filter((r) => r.state === 'approved').map((r) => r.orderItemId));

        let nextOrderStatus = 'in_progress';
        if (approvedItemIds.size === activeItems.length) {
          nextOrderStatus = 'completed';
        } else if (approvedItemIds.size > 0) {
          nextOrderStatus = 'partially_completed';
        } else if (approvedSets.length === 0) {
          nextOrderStatus = 'in_progress';
        }

        await tx
          .update(orders)
          .set({ status: nextOrderStatus, updatedAt: now })
          .where(eq(orders.id, itemRow.orderId));
      }

      await tx.insert(auditLogs).values({
        staffId: reviewerId,
        action: data.decision === 'approve' ? 'APPROVE_RESULT_SET' : 'REJECT_RESULT_SET',
        entityType: 'result_set',
        entityId: lockedRs.id,
        details: {
          orderItemId: itemRow.id,
          revision: lockedRs.revision,
          decision: data.decision,
          reason: data.reason || null,
          selfReview: isSelfReview,
          selfReviewException:
            isSelfReview && !policy.allowSelfReview && isLabAdministrator
              ? 'lab_administrator'
              : null,
          replacementDraftId: createdReplacementDraftId
        }
      });
    });

    const reviewed = await ResultsService.getResultSetById(resultSetId);
    return {
      reviewed,
      replacementDraftId: createdReplacementDraftId
    };
  }
}
