import {
  db,
  orders,
  orderItems,
  patients,
  samples,
  sampleItems,
  sampleEvents,
  resultSets,
  resultValues,
  resultSamples,
  reviewEvents,
  staffMembers,
  labProfiles,
  auditLogs
} from '@lab/db';
import { eq, desc, inArray, and, asc, sql } from 'drizzle-orm';
import {
  SaveDraftResult,
  SubmitResult,
  AmendResultInput,
  ResultWorkQueueQuery
} from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';
import {
  SnapshotParameter,
  validateParameterInput,
  evaluateRangeAndFlag
} from './rangeEvaluator.js';

const ELIGIBLE_SAMPLE_STATUSES = new Set(['received', 'processing', 'completed']);

export class ResultsService {
  static async getWorkQueue(query: ResultWorkQueueQuery) {
    const items = await db
      .select({
        orderItemId: orderItems.id,
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        orderCreatedAt: orders.createdAt,
        patientSnapshot: orders.patientSnapshot,
        patientName: patients.fullName,
        patientMrn: patients.mrn,
        testCode: orderItems.testCode,
        testName: orderItems.testName,
        sampleType: orderItems.sampleType,
        orderItemStatus: orderItems.status,
        parametersSnapshot: orderItems.parametersSnapshot
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .orderBy(desc(orders.createdAt), asc(orderItems.createdAt));

    const activeItems = items.filter(
      (it) => it.orderStatus !== 'cancelled' && it.orderItemStatus !== 'cancelled'
    );

    const itemIds = activeItems.map((i) => i.orderItemId);
    if (itemIds.length === 0) {
      return { items: [], total: 0, page: query.page, limit: query.limit };
    }

    const allSampleLinks = await db
      .select({
        orderItemId: sampleItems.orderItemId,
        sampleId: samples.id,
        barcode: samples.barcode,
        sampleType: samples.sampleType,
        status: samples.status,
        collectedAt: samples.collectedAt,
        receivedAt: samples.receivedAt
      })
      .from(sampleItems)
      .innerJoin(samples, eq(sampleItems.sampleId, samples.id))
      .where(inArray(sampleItems.orderItemId, itemIds));

    const allResultSets = await db
      .select({
        id: resultSets.id,
        orderItemId: resultSets.orderItemId,
        revision: resultSets.revision,
        state: resultSets.state,
        enteredBy: resultSets.enteredBy,
        enteredByName: staffMembers.fullName,
        submittedAt: resultSets.submittedAt,
        amendmentOfId: resultSets.amendmentOfId,
        amendmentReason: resultSets.amendmentReason,
        rowVersion: resultSets.rowVersion,
        updatedAt: resultSets.updatedAt
      })
      .from(resultSets)
      .leftJoin(staffMembers, eq(resultSets.enteredBy, staffMembers.id))
      .where(inArray(resultSets.orderItemId, itemIds))
      .orderBy(desc(resultSets.revision));

    const enriched = activeItems.map((item) => {
      const linkedSamples = allSampleLinks.filter((s) => s.orderItemId === item.orderItemId);
      const eligibleSamples = linkedSamples.filter((s) => ELIGIBLE_SAMPLE_STATUSES.has(s.status));
      const revisions = allResultSets.filter((r) => r.orderItemId === item.orderItemId);
      const activeRevision = revisions.find((r) => r.state === 'draft' || r.state === 'submitted') || null;
      const latestApproved = revisions.find((r) => r.state === 'approved') || null;
      const latestRevision = revisions[0] || null;

      const currentState = activeRevision
        ? activeRevision.state
        : latestApproved
          ? 'approved'
          : latestRevision
            ? latestRevision.state
            : 'pending_entry';

      return {
        ...item,
        orderCreatedAt: item.orderCreatedAt.toISOString(),
        samples: linkedSamples.map((s) => ({
          ...s,
          collectedAt: s.collectedAt ? s.collectedAt.toISOString() : null,
          receivedAt: s.receivedAt ? s.receivedAt.toISOString() : null,
          isEligibleForResult: ELIGIBLE_SAMPLE_STATUSES.has(s.status)
        })),
        hasEligibleSample: eligibleSamples.length > 0,
        currentState,
        activeRevision,
        latestApproved,
        revisionsCount: revisions.length
      };
    });

    const q = query.query?.trim().toLowerCase();
    const filtered = enriched.filter((row) => {
      if (query.state !== 'all' && row.currentState !== query.state) return false;
      if (q) {
        const hay = [
          row.orderNumber,
          row.patientName,
          row.patientMrn,
          row.testName || '',
          row.testCode || '',
          ...row.samples.map((s) => s.barcode)
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const offset = (query.page - 1) * query.limit;
    const paged = filtered.slice(offset, offset + query.limit);

    return {
      items: paged,
      total,
      page: query.page,
      limit: query.limit
    };
  }

  static async getOrderItemWorkspace(orderItemId: string) {
    const [row] = await db
      .select({
        orderItemId: orderItems.id,
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        orderStatus: orders.status,
        orderCreatedAt: orders.createdAt,
        patientSnapshot: orders.patientSnapshot,
        patientName: patients.fullName,
        patientMrn: patients.mrn,
        testCode: orderItems.testCode,
        testName: orderItems.testName,
        sampleType: orderItems.sampleType,
        orderItemStatus: orderItems.status,
        parametersSnapshot: orderItems.parametersSnapshot
      })
      .from(orderItems)
      .innerJoin(orders, eq(orderItems.orderId, orders.id))
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .where(eq(orderItems.id, orderItemId))
      .limit(1);

    if (!row) throw new HttpError(404, 'Order item not found');

    const linkedSamples = await db
      .select({
        sampleId: samples.id,
        barcode: samples.barcode,
        sampleType: samples.sampleType,
        status: samples.status,
        collectedAt: samples.collectedAt,
        receivedAt: samples.receivedAt
      })
      .from(sampleItems)
      .innerJoin(samples, eq(sampleItems.sampleId, samples.id))
      .where(eq(sampleItems.orderItemId, orderItemId));

    const revisions = await db
      .select({
        id: resultSets.id,
        orderItemId: resultSets.orderItemId,
        revision: resultSets.revision,
        previousRevisionId: resultSets.previousRevisionId,
        amendmentOfId: resultSets.amendmentOfId,
        state: resultSets.state,
        enteredBy: resultSets.enteredBy,
        enteredByName: staffMembers.fullName,
        submittedAt: resultSets.submittedAt,
        submittedBy: resultSets.submittedBy,
        amendmentReason: resultSets.amendmentReason,
        technicianNotes: resultSets.technicianNotes,
        rowVersion: resultSets.rowVersion,
        createdAt: resultSets.createdAt,
        updatedAt: resultSets.updatedAt
      })
      .from(resultSets)
      .leftJoin(staffMembers, eq(resultSets.enteredBy, staffMembers.id))
      .where(eq(resultSets.orderItemId, orderItemId))
      .orderBy(desc(resultSets.revision));

    const revIds = revisions.map((r) => r.id);
    const values = revIds.length > 0 ? await db.select().from(resultValues).where(inArray(resultValues.resultSetId, revIds)) : [];
    const revSamples =
      revIds.length > 0
        ? await db
            .select({
              resultSetId: resultSamples.resultSetId,
              sampleId: samples.id,
              barcode: samples.barcode,
              status: samples.status
            })
            .from(resultSamples)
            .innerJoin(samples, eq(resultSamples.sampleId, samples.id))
            .where(inArray(resultSamples.resultSetId, revIds))
        : [];
    const reviews =
      revIds.length > 0
        ? await db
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
            .where(inArray(reviewEvents.resultSetId, revIds))
        : [];

    const hydratedRevisions = revisions.map((r) => ({
      ...r,
      submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      values: values.filter((v) => v.resultSetId === r.id),
      samples: revSamples.filter((s) => s.resultSetId === r.id),
      review: reviews.find((rv) => rv.resultSetId === r.id) || null
    }));

    return {
      ...row,
      orderCreatedAt: row.orderCreatedAt.toISOString(),
      samples: linkedSamples.map((s) => ({
        ...s,
        collectedAt: s.collectedAt ? s.collectedAt.toISOString() : null,
        receivedAt: s.receivedAt ? s.receivedAt.toISOString() : null,
        isEligibleForResult: ELIGIBLE_SAMPLE_STATUSES.has(s.status)
      })),
      revisions: hydratedRevisions
    };
  }

  private static async getEarliestCollectionTime(tx: any, sampleIds: string[], fallbackDate: Date): Promise<string> {
    if (sampleIds.length === 0) return fallbackDate.toISOString();
    const events = await tx
      .select({ occurredAt: sampleEvents.occurredAt })
      .from(sampleEvents)
      .where(and(inArray(sampleEvents.sampleId, sampleIds), eq(sampleEvents.toStatus, 'collected')))
      .orderBy(asc(sampleEvents.occurredAt));
    if (events.length > 0) return events[0].occurredAt.toISOString();

    const sRows = await tx
      .select({ collectedAt: samples.collectedAt })
      .from(samples)
      .where(inArray(samples.id, sampleIds));
    const dates = sRows.map((s: any) => s.collectedAt).filter(Boolean).sort((a: Date, b: Date) => a.getTime() - b.getTime());
    return dates[0] ? dates[0].toISOString() : fallbackDate.toISOString();
  }

  private static async validateAndLockSamples(
    tx: any,
    orderId: string,
    orderItemId: string,
    expectedSampleType: string | null,
    sampleIds: string[],
    requireAtLeastOne: boolean
  ) {
    const uniqueSampleIds = Array.from(new Set(sampleIds)).sort();
    if (requireAtLeastOne && uniqueSampleIds.length === 0) {
      throw new HttpError(400, 'At least one received/processing/completed sample must be linked');
    }
    if (uniqueSampleIds.length === 0) return [];

    // Lock samples in UUID order
    await tx.execute(sql`SELECT id FROM samples WHERE id IN (${sql.join(uniqueSampleIds.map((id) => sql`${id}::uuid`), sql`, `)}) ORDER BY id FOR UPDATE`);

    const sampleRows = await tx.select().from(samples).where(inArray(samples.id, uniqueSampleIds));
    if (sampleRows.length !== uniqueSampleIds.length) {
      throw new HttpError(400, 'One or more specified samples do not exist');
    }

    const links = await tx
      .select()
      .from(sampleItems)
      .where(and(eq(sampleItems.orderItemId, orderItemId), inArray(sampleItems.sampleId, uniqueSampleIds)));
    const linkedSet = new Set(links.map((l: any) => l.sampleId));

    for (const s of sampleRows) {
      if (s.orderId !== orderId) {
        throw new HttpError(400, `Sample ${s.barcode} belongs to a different order`);
      }
      if (!linkedSet.has(s.id)) {
        throw new HttpError(400, `Sample ${s.barcode} is not linked to this test order item`);
      }
      if (expectedSampleType && s.sampleType !== expectedSampleType) {
        throw new HttpError(400, `Sample ${s.barcode} type "${s.sampleType}" does not match expected "${expectedSampleType}"`);
      }
      if (!ELIGIBLE_SAMPLE_STATUSES.has(s.status)) {
        throw new HttpError(
          400,
          `Sample ${s.barcode} is in "${s.status}" status; only received, processing, or completed samples can be used for results`
        );
      }
    }

    return sampleRows;
  }

  static async saveDraft(data: SaveDraftResult, userId: string) {
    const resultSetId = await db.transaction(async (tx) => {
      // Lock order -> orderItem
      const [itemRow] = await tx.select().from(orderItems).where(eq(orderItems.id, data.orderItemId)).limit(1);
      if (!itemRow) throw new HttpError(404, 'Order item not found');

      await tx.execute(sql`SELECT id FROM orders WHERE id = ${itemRow.orderId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM order_items WHERE id = ${itemRow.id}::uuid FOR UPDATE`);

      const [orderRow] = await tx.select().from(orders).where(eq(orders.id, itemRow.orderId)).limit(1);
      if (!orderRow || orderRow.status === 'cancelled' || itemRow.status === 'cancelled') {
        throw new HttpError(400, 'Cannot enter results for a cancelled order or test item');
      }

      const [profile] = await tx.select().from(labProfiles).limit(1);
      const timezone = profile?.timezone || 'Asia/Karachi';

      // Default to eligible linked samples if caller passed empty sampleIds on initial draft
      let targetSampleIds = data.sampleIds;
      if (targetSampleIds.length === 0) {
        const linked = await tx
          .select({ sampleId: samples.id, status: samples.status })
          .from(sampleItems)
          .innerJoin(samples, eq(sampleItems.sampleId, samples.id))
          .where(eq(sampleItems.orderItemId, itemRow.id));
        targetSampleIds = linked.filter((s) => ELIGIBLE_SAMPLE_STATUSES.has(s.status)).map((s) => s.sampleId);
      }

      await this.validateAndLockSamples(tx, orderRow.id, itemRow.id, itemRow.sampleType, targetSampleIds, false);

      // Lock existing revisions for this orderItem
      await tx.execute(sql`SELECT id FROM result_sets WHERE order_item_id = ${itemRow.id}::uuid ORDER BY id FOR UPDATE`);
      const existingRevs = await tx
        .select()
        .from(resultSets)
        .where(eq(resultSets.orderItemId, itemRow.id))
        .orderBy(desc(resultSets.revision));

      const submittedRev = existingRevs.find((r) => r.state === 'submitted');
      if (submittedRev) {
        throw new HttpError(409, 'A submitted revision is pending review; cannot edit draft while under review');
      }

      let draftRev = existingRevs.find((r) => r.state === 'draft');
      const latestRev = existingRevs[0] || null;
      const latestApproved = existingRevs.find((r) => r.state === 'approved') || null;

      if (!draftRev && latestApproved) {
        throw new HttpError(409, 'Results are already approved. Start an explicit amendment to create a new revision.');
      }

      if (draftRev) {
        if (data.rowVersion !== undefined && Number(draftRev.rowVersion) !== data.rowVersion) {
          throw new HttpError(409, 'Draft was modified concurrently; please reload and try again');
        }
        const [updated] = await tx
          .update(resultSets)
          .set({
            enteredBy: userId,
            technicianNotes: data.technicianNotes ?? draftRev.technicianNotes,
            rowVersion: Number(draftRev.rowVersion) + 1,
            updatedAt: new Date()
          })
          .where(eq(resultSets.id, draftRev.id))
          .returning();
        draftRev = updated;
      } else {
        const nextRevision = (latestRev ? latestRev.revision : 0) + 1;
        const [created] = await tx
          .insert(resultSets)
          .values({
            orderItemId: itemRow.id,
            revision: nextRevision,
            previousRevisionId: latestRev ? latestRev.id : null,
            amendmentOfId: null,
            state: 'draft',
            enteredBy: userId,
            technicianNotes: data.technicianNotes ?? null
          })
          .returning();
        draftRev = created;
      }

      // Sync sample links
      await tx.delete(resultSamples).where(eq(resultSamples.resultSetId, draftRev.id));
      for (const sid of Array.from(new Set(targetSampleIds))) {
        await tx.insert(resultSamples).values({ resultSetId: draftRev.id, sampleId: sid });
      }

      // Validate and upsert values against ordered parameter snapshot
      const paramsSnapshot: SnapshotParameter[] = Array.isArray(itemRow.parametersSnapshot)
        ? (itemRow.parametersSnapshot as SnapshotParameter[])
        : [];
      const paramMap = new Map(paramsSnapshot.map((p) => [p.parameterId, p]));
      const basisTimeIso = await this.getEarliestCollectionTime(tx, targetSampleIds, orderRow.createdAt);
      const patientSnapshot = (orderRow.patientSnapshot as any) || {};

      await tx.delete(resultValues).where(eq(resultValues.resultSetId, draftRev.id));
      for (const valInput of data.values) {
        const param = paramMap.get(valInput.orderParameterId);
        if (!param) {
          throw new HttpError(400, `Parameter ${valInput.orderParameterId} does not belong to this ordered test`);
        }

        const parsed = validateParameterInput(param, valInput);
        const { appliedRange, rangeFlag } = evaluateRangeAndFlag({
          param,
          numericValue: parsed.numericValue !== null ? Number(parsed.numericValue) : null,
          patientSnapshot,
          basisTimeIso,
          timezone
        });

        await tx.insert(resultValues).values({
          resultSetId: draftRev.id,
          orderParameterId: param.parameterId,
          parameterName: param.name,
          resultType: param.resultType,
          numericValue: parsed.numericValue,
          textValue: parsed.textValue,
          choiceCode: parsed.choiceCode,
          comment: valInput.comment?.trim() || null,
          unitSnapshot: param.unit || null,
          appliedRange,
          rangeFlag
        });
      }

      if (orderRow.status === 'pending_sample') {
        await tx
          .update(orders)
          .set({ status: 'in_progress', updatedAt: new Date() })
          .where(eq(orders.id, orderRow.id));
      }

      await tx.insert(auditLogs).values({
        staffId: userId,
        action: 'SAVE_RESULT_DRAFT',
        entityType: 'result_set',
        entityId: draftRev.id,
        details: { orderItemId: itemRow.id, revision: draftRev.revision }
      });

      return draftRev.id;
    });

    return this.getResultSetById(resultSetId);
  }

  static async submitResultSet(resultSetId: string, data: SubmitResult, userId: string) {
    await db.transaction(async (tx) => {
      const [rs] = await tx.select().from(resultSets).where(eq(resultSets.id, resultSetId)).limit(1);
      if (!rs) throw new HttpError(404, 'Result set not found');

      const [itemRow] = await tx.select().from(orderItems).where(eq(orderItems.id, rs.orderItemId)).limit(1);
      if (!itemRow) throw new HttpError(404, 'Order item not found');

      await tx.execute(sql`SELECT id FROM orders WHERE id = ${itemRow.orderId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM order_items WHERE id = ${itemRow.id}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM result_sets WHERE id = ${rs.id}::uuid FOR UPDATE`);

      const [lockedRs] = await tx.select().from(resultSets).where(eq(resultSets.id, rs.id)).limit(1);
      if (!lockedRs || lockedRs.state !== 'draft') {
        throw new HttpError(409, `Cannot submit result set in "${lockedRs?.state}" state`);
      }
      if (data.rowVersion !== undefined && Number(lockedRs.rowVersion) !== data.rowVersion) {
        throw new HttpError(409, 'Result draft was updated concurrently; please reload');
      }

      const [orderRow] = await tx.select().from(orders).where(eq(orders.id, itemRow.orderId)).limit(1);
      if (!orderRow || orderRow.status === 'cancelled' || itemRow.status === 'cancelled') {
        throw new HttpError(400, 'Cannot submit results for a cancelled order or item');
      }

      const [profile] = await tx.select().from(labProfiles).limit(1);
      const timezone = profile?.timezone || 'Asia/Karachi';

      // Determine sample IDs (either from payload or already linked to draft)
      let sampleIds = data.sampleIds;
      if (!sampleIds) {
        const existingLinks = await tx.select().from(resultSamples).where(eq(resultSamples.resultSetId, lockedRs.id));
        sampleIds = existingLinks.map((l) => l.sampleId);
      }

      await this.validateAndLockSamples(tx, orderRow.id, itemRow.id, itemRow.sampleType, sampleIds, true);

      // Update sample links if provided
      if (data.sampleIds) {
        await tx.delete(resultSamples).where(eq(resultSamples.resultSetId, lockedRs.id));
        for (const sid of Array.from(new Set(sampleIds))) {
          await tx.insert(resultSamples).values({ resultSetId: lockedRs.id, sampleId: sid });
        }
      }

      const paramsSnapshot: SnapshotParameter[] = Array.isArray(itemRow.parametersSnapshot)
        ? (itemRow.parametersSnapshot as SnapshotParameter[])
        : [];
      const paramMap = new Map(paramsSnapshot.map((p) => [p.parameterId, p]));
      const basisTimeIso = await this.getEarliestCollectionTime(tx, sampleIds, orderRow.createdAt);
      const patientSnapshot = (orderRow.patientSnapshot as any) || {};

      // If values provided in submit payload, replace draft values first
      if (data.values) {
        await tx.delete(resultValues).where(eq(resultValues.resultSetId, lockedRs.id));
        for (const valInput of data.values) {
          const param = paramMap.get(valInput.orderParameterId);
          if (!param) {
            throw new HttpError(400, `Parameter ${valInput.orderParameterId} does not belong to this ordered test`);
          }
          const parsed = validateParameterInput(param, valInput);
          const { appliedRange, rangeFlag } = evaluateRangeAndFlag({
            param,
            numericValue: parsed.numericValue !== null ? Number(parsed.numericValue) : null,
            patientSnapshot,
            basisTimeIso,
            timezone
          });

          await tx.insert(resultValues).values({
            resultSetId: lockedRs.id,
            orderParameterId: param.parameterId,
            parameterName: param.name,
            resultType: param.resultType,
            numericValue: parsed.numericValue,
            textValue: parsed.textValue,
            choiceCode: parsed.choiceCode,
            comment: valInput.comment?.trim() || null,
            unitSnapshot: param.unit || null,
            appliedRange,
            rangeFlag
          });
        }
      } else {
        // Re-evaluate ranges with final locked samples & basis_time before freezing
        const currentValues = await tx.select().from(resultValues).where(eq(resultValues.resultSetId, lockedRs.id));
        for (const v of currentValues) {
          const param = paramMap.get(v.orderParameterId);
          if (!param) continue;
          const { appliedRange, rangeFlag } = evaluateRangeAndFlag({
            param,
            numericValue: v.numericValue !== null ? Number(v.numericValue) : null,
            patientSnapshot,
            basisTimeIso,
            timezone
          });
          await tx
            .update(resultValues)
            .set({ appliedRange, rangeFlag, updatedAt: new Date() })
            .where(eq(resultValues.id, v.id));
        }
      }

      // Verify all required parameters have stored values
      const finalValues = await tx.select().from(resultValues).where(eq(resultValues.resultSetId, lockedRs.id));
      const filledParamIds = new Set(finalValues.map((v) => v.orderParameterId));
      const missingParams = paramsSnapshot.filter((p) => p.required !== false && !filledParamIds.has(p.parameterId));
      if (missingParams.length > 0) {
        throw new HttpError(
          400,
          `Missing required parameter values: ${missingParams.map((p) => p.name).join(', ')}`
        );
      }

      const now = new Date();
      await tx
        .update(resultSets)
        .set({
          state: 'submitted',
          submittedBy: userId,
          submittedAt: now,
          technicianNotes: data.technicianNotes !== undefined ? data.technicianNotes : lockedRs.technicianNotes,
          rowVersion: Number(lockedRs.rowVersion) + 1,
          updatedAt: now
        })
        .where(eq(resultSets.id, lockedRs.id));

      await tx
        .update(orderItems)
        .set({ status: 'submitted' })
        .where(eq(orderItems.id, itemRow.id));

      await tx.insert(auditLogs).values({
        staffId: userId,
        action: 'SUBMIT_RESULT_SET',
        entityType: 'result_set',
        entityId: lockedRs.id,
        details: { orderItemId: itemRow.id, revision: lockedRs.revision, sampleIds }
      });
    });

    return this.getResultSetById(resultSetId);
  }

  static async createAmendment(orderItemId: string, data: AmendResultInput, userId: string) {
    const newDraftId = await db.transaction(async (tx) => {
      const [itemRow] = await tx.select().from(orderItems).where(eq(orderItems.id, orderItemId)).limit(1);
      if (!itemRow) throw new HttpError(404, 'Order item not found');

      await tx.execute(sql`SELECT id FROM orders WHERE id = ${itemRow.orderId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM order_items WHERE id = ${itemRow.id}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM result_sets WHERE order_item_id = ${itemRow.id}::uuid ORDER BY id FOR UPDATE`);

      const existingRevs = await tx
        .select()
        .from(resultSets)
        .where(eq(resultSets.orderItemId, itemRow.id))
        .orderBy(desc(resultSets.revision));

      const inProgress = existingRevs.find((r) => r.state === 'draft' || r.state === 'submitted');
      if (inProgress) {
        throw new HttpError(409, `An in-progress revision (Rev ${inProgress.revision}, ${inProgress.state}) already exists`);
      }

      const latestApproved = existingRevs.find((r) => r.state === 'approved');
      if (!latestApproved) {
        throw new HttpError(400, 'Cannot amend an item that does not have an approved result revision');
      }

      const latestRev = existingRevs[0];
      const [newDraft] = await tx
        .insert(resultSets)
        .values({
          orderItemId: itemRow.id,
          revision: latestRev.revision + 1,
          previousRevisionId: latestRev.id,
          amendmentOfId: latestApproved.id,
          state: 'draft',
          enteredBy: userId,
          amendmentReason: data.reason.trim(),
          technicianNotes: latestApproved.technicianNotes
        })
        .returning();

      // Copy values & samples from latestApproved into new draft
      const prevValues = await tx.select().from(resultValues).where(eq(resultValues.resultSetId, latestApproved.id));
      for (const v of prevValues) {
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

      const prevSamples = await tx.select().from(resultSamples).where(eq(resultSamples.resultSetId, latestApproved.id));
      for (const s of prevSamples) {
        await tx.insert(resultSamples).values({
          resultSetId: newDraft.id,
          sampleId: s.sampleId
        });
      }

      await tx.insert(auditLogs).values({
        staffId: userId,
        action: 'CREATE_RESULT_AMENDMENT',
        entityType: 'result_set',
        entityId: newDraft.id,
        details: {
          orderItemId: itemRow.id,
          amendmentOfId: latestApproved.id,
          revision: newDraft.revision,
          reason: data.reason.trim()
        }
      });

      return newDraft.id;
    });

    return this.getResultSetById(newDraftId);
  }

  static async getResultSetById(resultSetId: string) {
    const [rs] = await db
      .select({
        id: resultSets.id,
        orderItemId: resultSets.orderItemId,
        revision: resultSets.revision,
        previousRevisionId: resultSets.previousRevisionId,
        amendmentOfId: resultSets.amendmentOfId,
        state: resultSets.state,
        enteredBy: resultSets.enteredBy,
        enteredByName: staffMembers.fullName,
        submittedAt: resultSets.submittedAt,
        submittedBy: resultSets.submittedBy,
        amendmentReason: resultSets.amendmentReason,
        technicianNotes: resultSets.technicianNotes,
        rowVersion: resultSets.rowVersion,
        createdAt: resultSets.createdAt,
        updatedAt: resultSets.updatedAt
      })
      .from(resultSets)
      .leftJoin(staffMembers, eq(resultSets.enteredBy, staffMembers.id))
      .where(eq(resultSets.id, resultSetId))
      .limit(1);

    if (!rs) throw new HttpError(404, 'Result set not found');

    const values = await db.select().from(resultValues).where(eq(resultValues.resultSetId, rs.id));
    const linkedSamples = await db
      .select({
        sampleId: samples.id,
        barcode: samples.barcode,
        sampleType: samples.sampleType,
        status: samples.status
      })
      .from(resultSamples)
      .innerJoin(samples, eq(resultSamples.sampleId, samples.id))
      .where(eq(resultSamples.resultSetId, rs.id));
    const [review] = await db
      .select({
        id: reviewEvents.id,
        reviewerId: reviewEvents.reviewerId,
        reviewerName: staffMembers.fullName,
        decision: reviewEvents.decision,
        reason: reviewEvents.reason,
        decidedAt: reviewEvents.decidedAt
      })
      .from(reviewEvents)
      .leftJoin(staffMembers, eq(reviewEvents.reviewerId, staffMembers.id))
      .where(eq(reviewEvents.resultSetId, rs.id))
      .limit(1);

    return {
      ...rs,
      submittedAt: rs.submittedAt ? rs.submittedAt.toISOString() : null,
      createdAt: rs.createdAt.toISOString(),
      updatedAt: rs.updatedAt.toISOString(),
      values,
      samples: linkedSamples,
      review: review ? { ...review, decidedAt: review.decidedAt.toISOString() } : null
    };
  }
}
