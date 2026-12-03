import crypto from 'crypto';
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
  reports,
  reportVersions,
  reportResults,
  storedFiles,
  staffMembers,
  labProfiles,
  auditLogs
} from '@lab/db';
import { eq, desc, asc, inArray, sql } from 'drizzle-orm';
import { PublishReportInput } from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';
import { PdfService, ReportContentSnapshot } from '../../services/pdf.service.js';
import { StorageService } from '../../services/storage.service.js';
import { PolicyService } from '../settings/policy.service.js';

export class ReportsService {
  static async listOrdersForReports(queryStr?: string) {
    const orderRows = await db
      .select({
        orderId: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        patientSnapshot: orders.patientSnapshot,
        patientName: patients.fullName,
        patientMrn: patients.mrn,
        createdAt: orders.createdAt
      })
      .from(orders)
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .orderBy(desc(orders.createdAt))
      .limit(100);

    const orderIds = orderRows.map((o) => o.orderId);
    if (orderIds.length === 0) return [];

    const allItems = await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds));
    const itemIds = allItems.map((i) => i.id);
    const approvedSets =
      itemIds.length > 0
        ? await db
            .select({ orderItemId: resultSets.orderItemId, state: resultSets.state })
            .from(resultSets)
            .where(inArray(resultSets.orderItemId, itemIds))
        : [];
    const approvedItemSet = new Set(approvedSets.filter((r) => r.state === 'approved').map((r) => r.orderItemId));

    const allReports = await db.select().from(reports).where(inArray(reports.orderId, orderIds));
    const reportIds = allReports.map((r) => r.id);
    const allVersions =
      reportIds.length > 0
        ? await db
            .select()
            .from(reportVersions)
            .where(inArray(reportVersions.reportId, reportIds))
            .orderBy(desc(reportVersions.version))
        : [];

    const q = queryStr?.trim().toLowerCase();

    return orderRows
      .filter((o) => {
        if (!q) return true;
        return [o.orderNumber, o.patientName, o.patientMrn].join(' ').toLowerCase().includes(q);
      })
      .map((o) => {
        const items = allItems.filter((i) => i.orderId === o.orderId && i.status !== 'cancelled');
        const approvedCount = items.filter((i) => approvedItemSet.has(i.id)).length;
        const rep = allReports.find((r) => r.orderId === o.orderId);
        const versions = rep ? allVersions.filter((v) => v.reportId === rep.id) : [];
        const latestReleased = versions.find((v) => v.state === 'released') || null;
        return {
          ...o,
          createdAt: o.createdAt.toISOString(),
          totalActiveTests: items.length,
          approvedTestsCount: approvedCount,
          releasedVersionsCount: versions.filter((v) => v.state === 'released').length,
          latestReleasedVersion: latestReleased
            ? {
                id: latestReleased.id,
                version: latestReleased.version,
                isPartial: latestReleased.isPartial,
                fileId: latestReleased.fileId,
                releasedAt: latestReleased.releasedAt?.toISOString() || null
              }
            : null
        };
      });
  }

  private static async buildSnapshotContext(tx: any, orderId: string, nextVersion: number, correctionReason: string | null) {
    const [orderRow] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!orderRow) throw new HttpError(404, 'Order not found');
    if (orderRow.status === 'cancelled') {
      throw new HttpError(400, 'Cannot build report for a cancelled order');
    }

    const [patientRow] = await tx.select().from(patients).where(eq(patients.id, orderRow.patientId)).limit(1);
    const [profile] = await tx.select().from(labProfiles).limit(1);
    if (!profile) throw new HttpError(500, 'Lab profile is not configured');

    const items = await tx
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, orderRow.id))
      .orderBy(asc(orderItems.createdAt), asc(orderItems.id));

    const activeItems = items.filter((i: any) => i.status !== 'cancelled');
    const cancelledItems = items.filter((i: any) => i.status === 'cancelled');

    const activeIds = activeItems.map((i: any) => i.id);
    const allSets =
      activeIds.length > 0
        ? await tx
            .select()
            .from(resultSets)
            .where(inArray(resultSets.orderItemId, activeIds))
            .orderBy(desc(resultSets.revision))
        : [];

    // Latest approved revision per item
    const approvedByItem = new Map<string, any>();
    for (const s of allSets) {
      if (s.state === 'approved' && !approvedByItem.has(s.orderItemId)) {
        approvedByItem.set(s.orderItemId, s);
      }
    }

    const includedSets = activeItems
      .map((item: any, idx: number) => ({ item, resultSet: approvedByItem.get(item.id), position: idx }))
      .filter((x: any) => Boolean(x.resultSet));

    const pendingTests = activeItems
      .filter((item: any) => !approvedByItem.has(item.id))
      .map((item: any) => ({
        testCode: item.testCode || '',
        testName: item.testName || '',
        sampleType: item.sampleType || '',
        status: item.status
      }));

    const approvedSetIds = includedSets.map((x: any) => x.resultSet.id);
    const allValues =
      approvedSetIds.length > 0
        ? await tx.select().from(resultValues).where(inArray(resultValues.resultSetId, approvedSetIds))
        : [];
    const allReviews =
      approvedSetIds.length > 0
        ? await tx.select().from(reviewEvents).where(inArray(reviewEvents.resultSetId, approvedSetIds))
        : [];
    const allResultSamples =
      approvedSetIds.length > 0
        ? await tx
            .select({
              resultSetId: resultSamples.resultSetId,
              barcode: samples.barcode,
              collectedAt: samples.collectedAt,
              receivedAt: samples.receivedAt
            })
            .from(resultSamples)
            .innerJoin(samples, eq(resultSamples.sampleId, samples.id))
            .where(inArray(resultSamples.resultSetId, approvedSetIds))
        : [];

    const staffIds = Array.from(
      new Set([
        ...includedSets.map((x: any) => x.resultSet.enteredBy),
        ...allReviews.map((r: any) => r.reviewerId)
      ].filter(Boolean))
    );
    const staffRows =
      staffIds.length > 0 ? await tx.select().from(staffMembers).where(inArray(staffMembers.id, staffIds)) : [];
    const staffMap = new Map(staffRows.map((s: any) => [s.id, s.fullName]));

    const pSnap: any = orderRow.patientSnapshot || {
      patientNumber: patientRow?.mrn || 'N/A',
      fullName: patientRow?.fullName || 'Unknown',
      gender: patientRow?.gender || 'unknown',
      dateOfBirth: patientRow?.dateOfBirth || null
    };

    const snapshotResults = includedSets.map(({ item, resultSet }: any) => {
      const review = allReviews.find((rv: any) => rv.resultSetId === resultSet.id);
      const vals = allValues.filter((v: any) => v.resultSetId === resultSet.id);
      const sLinks = allResultSamples
        .filter((s: any) => s.resultSetId === resultSet.id)
        .map((s: any) => ({
          barcode: s.barcode,
          collectedAt: s.collectedAt ? s.collectedAt.toISOString() : null,
          receivedAt: s.receivedAt ? s.receivedAt.toISOString() : null
        }));

      const paramOrderMap = new Map<string, number>();
      if (Array.isArray(item.parametersSnapshot)) {
        item.parametersSnapshot.forEach((p: any, i: number) => paramOrderMap.set(p.parameterId, i));
      }
      vals.sort(
        (a: any, b: any) => (paramOrderMap.get(a.orderParameterId) ?? 999) - (paramOrderMap.get(b.orderParameterId) ?? 999)
      );

      return {
        orderItemId: item.id,
        resultSetId: resultSet.id,
        revision: resultSet.revision,
        testCode: item.testCode || '',
        testName: item.testName || '',
        sampleType: item.sampleType || '',
        samples: sLinks,
        enteredByName: String(staffMap.get(resultSet.enteredBy) || 'Lab Staff'),
        reviewerName: String(staffMap.get(review?.reviewerId) || 'Authorized Reviewer'),
        decidedAt: review?.decidedAt ? review.decidedAt.toISOString() : new Date().toISOString(),
        technicianNotes: resultSet.technicianNotes || null,
        values: vals.map((v: any) => ({
          parameterName: v.parameterName,
          displayValue:
            v.numericValue !== null && v.numericValue !== undefined
              ? String(Number(v.numericValue))
              : v.choiceCode || v.textValue || '',
          unit: v.unitSnapshot || null,
          referenceRange: (v.appliedRange as any)?.displayText || 'N/A',
          rangeFlag: v.rangeFlag,
          comment: v.comment || null
        }))
      };
    });

    const contentSnapshot: ReportContentSnapshot = {
      schemaVersion: 1,
      templateVersion: 'v0.3-standard',
      orderId: orderRow.id,
      orderNumber: orderRow.orderNumber,
      timezone: profile.timezone || 'Asia/Karachi',
      version: nextVersion,
      isPartial: pendingTests.length > 0,
      correctionReason,
      generatedAt: new Date().toISOString(),
      lab: {
        name: profile.name,
        tagline: profile.tagline,
        phone: profile.phone,
        email: profile.email,
        address: profile.address,
        city: profile.city,
        country: profile.country,
        reportHeader: profile.reportHeader,
        reportFooter: profile.reportFooter
      },
      patient: {
        patientNumber: pSnap.patientNumber,
        fullName: pSnap.fullName,
        gender: pSnap.gender,
        age: pSnap.age || null,
        dateOfBirth: pSnap.dateOfBirth || null,
        ageEstimated: Boolean(pSnap.birthDateEstimated),
        phone: pSnap.phone || null,
        correctionReason: pSnap.correctionReason || null,
        originalSnapshot: pSnap.originalSnapshot || null
      },
      referringDoctor: orderRow.referringDoctor || null,
      results: snapshotResults,
      pendingTests,
      cancelledTests: cancelledItems.map((c: any) => ({
        testCode: c.testCode || '',
        testName: c.testName || ''
      }))
    };

    return {
      orderRow,
      includedSets,
      pendingTests,
      contentSnapshot
    };
  }

  static async getOrderReportDetails(orderId: string) {
    const [orderRow] = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        status: orders.status,
        patientSnapshot: orders.patientSnapshot,
        referringDoctor: orders.referringDoctor,
        createdAt: orders.createdAt
      })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    if (!orderRow) throw new HttpError(404, 'Order not found');

    const policy = await PolicyService.getPolicy();
    const [rep] = await db.select().from(reports).where(eq(reports.orderId, orderId)).limit(1);
    const versions = rep
      ? await db
          .select({
            id: reportVersions.id,
            version: reportVersions.version,
            previousVersionId: reportVersions.previousVersionId,
            state: reportVersions.state,
            isPartial: reportVersions.isPartial,
            correctionReason: reportVersions.correctionReason,
            contentSnapshot: reportVersions.contentSnapshot,
            fileId: reportVersions.fileId,
            requestedBy: reportVersions.requestedBy,
            releasedBy: reportVersions.releasedBy,
            releasedAt: reportVersions.releasedAt,
            failureReason: reportVersions.failureReason,
            createdAt: reportVersions.createdAt
          })
          .from(reportVersions)
          .where(eq(reportVersions.reportId, rep.id))
          .orderBy(desc(reportVersions.version))
      : [];

    const staffIds = Array.from(
      new Set(versions.flatMap((v) => [v.requestedBy, v.releasedBy].filter(Boolean) as string[]))
    );
    const staffRows = staffIds.length > 0 ? await db.select().from(staffMembers).where(inArray(staffMembers.id, staffIds)) : [];
    const staffMap = new Map(staffRows.map((s) => [s.id, s.fullName]));

    const latestReleased = versions.find((v) => v.state === 'released') || null;
    const nextVersion = versions.length > 0 ? versions[0].version + 1 : 1;

    let preview: ReportContentSnapshot | null = null;
    let requiresCorrectionReason = false;
    let correctionReasonHint: string | null = null;

    if (orderRow.status !== 'cancelled') {
      const ctx = await this.buildSnapshotContext(db, orderId, nextVersion, null);
      preview = ctx.contentSnapshot;

      if (latestReleased) {
        const prevResults = await db
          .select()
          .from(reportResults)
          .where(eq(reportResults.reportVersionId, latestReleased.id));
        const prevSnap: any = latestReleased.contentSnapshot || {};
        const prevResultSetIds = new Set(prevResults.map((r) => r.resultSetId));
        const prevOrderItemToSet = new Map<string, string>();
        for (const r of prevSnap.results || []) {
          prevOrderItemToSet.set(r.orderItemId, r.resultSetId);
        }

        // Replaced result revision or corrected patient snapshot requires correctionReason
        const replacedAnyItem = ctx.includedSets.some((x: any) => {
          const prevSetId = prevOrderItemToSet.get(x.item.id);
          return prevSetId && prevSetId !== x.resultSet.id;
        });

        const prevPatientJson = JSON.stringify({
          fullName: prevSnap.patient?.fullName,
          gender: prevSnap.patient?.gender,
          dateOfBirth: prevSnap.patient?.dateOfBirth,
          patientNumber: prevSnap.patient?.patientNumber
        });
        const currPatientJson = JSON.stringify({
          fullName: ctx.contentSnapshot.patient.fullName,
          gender: ctx.contentSnapshot.patient.gender,
          dateOfBirth: ctx.contentSnapshot.patient.dateOfBirth,
          patientNumber: ctx.contentSnapshot.patient.patientNumber
        });

        if (replacedAnyItem || prevPatientJson !== currPatientJson || prevResultSetIds.size === 0) {
          requiresCorrectionReason = replacedAnyItem || prevPatientJson !== currPatientJson;
          if (ctx.contentSnapshot.patient.correctionReason) {
            correctionReasonHint = ctx.contentSnapshot.patient.correctionReason;
          } else if (replacedAnyItem) {
            const amendedItem = ctx.includedSets.find((x: any) => {
              const prevSetId = prevOrderItemToSet.get(x.item.id);
              return prevSetId && prevSetId !== x.resultSet.id;
            });
            correctionReasonHint = amendedItem?.resultSet?.amendmentReason || null;
          }
        }
      }
    }

    return {
      order: {
        ...orderRow,
        createdAt: orderRow.createdAt.toISOString()
      },
      policy: {
        allowPartialRelease: policy.allowPartialReports
      },
      requiresCorrectionReason,
      correctionReasonHint,
      preview,
      versions: versions.map((v) => ({
        ...v,
        requestedByName: staffMap.get(v.requestedBy) || 'Staff',
        releasedByName: v.releasedBy ? staffMap.get(v.releasedBy) || 'Staff' : null,
        releasedAt: v.releasedAt ? v.releasedAt.toISOString() : null,
        createdAt: v.createdAt.toISOString()
      }))
    };
  }

  static async publishReport(orderId: string, input: PublishReportInput, userId: string) {
    const policy = await PolicyService.getPolicy();

    // Phase 1: Lock order, order_items, report, and insert 'building' version
    const buildState = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM order_items WHERE order_id = ${orderId}::uuid ORDER BY id FOR UPDATE`);

      let [rep] = await tx.select().from(reports).where(eq(reports.orderId, orderId)).limit(1);
      if (!rep) {
        const [createdRep] = await tx.insert(reports).values({ orderId }).returning();
        rep = createdRep;
      }
      await tx.execute(sql`SELECT id FROM reports WHERE id = ${rep.id}::uuid FOR UPDATE`);

      const existingVersions = await tx
        .select()
        .from(reportVersions)
        .where(eq(reportVersions.reportId, rep.id))
        .orderBy(desc(reportVersions.version));

      const latestReleased = existingVersions.find((v) => v.state === 'released') || null;
      const nextVersion = existingVersions.length > 0 ? existingVersions[0].version + 1 : 1;

      const ctx = await this.buildSnapshotContext(tx, orderId, nextVersion, input.correctionReason?.trim() || null);

      if (ctx.includedSets.length === 0) {
        throw new HttpError(400, 'At least one approved test result is required before publishing a report');
      }
      if (ctx.pendingTests.length > 0 && !policy.allowPartialReports) {
        throw new HttpError(400, 'Partial report release is disabled while tests remain pending');
      }

      // Check whether replacing previously released values or identity
      let finalCorrectionReason = input.correctionReason?.trim() || null;
      if (latestReleased) {
        const prevSnap: any = latestReleased.contentSnapshot || {};
        const prevItemToSet = new Map<string, string>();
        for (const r of prevSnap.results || []) {
          prevItemToSet.set(r.orderItemId, r.resultSetId);
        }

        const replacedAnyItem = ctx.includedSets.some((x: any) => {
          const prevSetId = prevItemToSet.get(x.item.id);
          return prevSetId && prevSetId !== x.resultSet.id;
        });
        const identityChanged =
          JSON.stringify({
            fullName: prevSnap.patient?.fullName,
            gender: prevSnap.patient?.gender,
            dateOfBirth: prevSnap.patient?.dateOfBirth,
            patientNumber: prevSnap.patient?.patientNumber
          }) !==
          JSON.stringify({
            fullName: ctx.contentSnapshot.patient.fullName,
            gender: ctx.contentSnapshot.patient.gender,
            dateOfBirth: ctx.contentSnapshot.patient.dateOfBirth,
            patientNumber: ctx.contentSnapshot.patient.patientNumber
          });

        if (replacedAnyItem || identityChanged) {
          if (!finalCorrectionReason) {
            finalCorrectionReason =
              ctx.contentSnapshot.patient.correctionReason ||
              ctx.includedSets.find((x: any) => {
                const prev = prevItemToSet.get(x.item.id);
                return prev && prev !== x.resultSet.id;
              })?.resultSet?.amendmentReason ||
              null;
          }
          if (!finalCorrectionReason || finalCorrectionReason.length < 3) {
            throw new HttpError(
              400,
              'A correction or amendment reason is required when replacing previously reported results or patient identity'
            );
          }
          ctx.contentSnapshot.correctionReason = finalCorrectionReason;
        }
      }

      const [versionRow] = await tx
        .insert(reportVersions)
        .values({
          reportId: rep.id,
          version: nextVersion,
          previousVersionId: latestReleased ? latestReleased.id : null,
          state: 'building',
          isPartial: ctx.pendingTests.length > 0,
          correctionReason: finalCorrectionReason,
          contentSnapshot: ctx.contentSnapshot,
          requestedBy: userId
        })
        .returning();

      for (let idx = 0; idx < ctx.includedSets.length; idx++) {
        await tx.insert(reportResults).values({
          reportVersionId: versionRow.id,
          resultSetId: ctx.includedSets[idx].resultSet.id,
          position: idx
        });
      }

      return {
        reportId: rep.id,
        versionId: versionRow.id,
        version: nextVersion,
        orderNumber: ctx.orderRow.orderNumber,
        contentSnapshot: ctx.contentSnapshot,
        expectedResultSetIds: ctx.includedSets.map((x: any) => x.resultSet.id),
        patientSnapshotJson: JSON.stringify(ctx.orderRow.patientSnapshot || {})
      };
    });

    // Phase 2: Render PDF bytes privately and store file
    let storedFileId: string | null = null;
    try {
      const pdfBytes = await PdfService.generateReportPdf(buildState.contentSnapshot);
      const storageKey = `reports/${orderId}/report-v${buildState.version}-${crypto.randomUUID()}.pdf`;
      const saved = await StorageService.saveFile(storageKey, pdfBytes);

      const [fileRow] = await db
        .insert(storedFiles)
        .values({
          storageKey,
          mediaType: 'application/pdf',
          byteSize: saved.byteSize,
          sha256: saved.sha256,
          purpose: 'report',
          status: 'ready',
          createdBy: userId
        })
        .returning();

      storedFileId = fileRow.id;
    } catch (renderErr: any) {
      await db
        .update(reportVersions)
        .set({
          state: 'failed',
          failureReason: renderErr?.message || 'PDF generation failed',
          updatedAt: new Date()
        })
        .where(eq(reportVersions.id, buildState.versionId));
      throw new HttpError(500, `Report PDF generation failed: ${renderErr?.message || 'Unknown error'}`);
    }

    // Phase 3: Re-lock and revalidate approvals & patient identity before releasing
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM orders WHERE id = ${orderId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM order_items WHERE order_id = ${orderId}::uuid ORDER BY id FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM reports WHERE id = ${buildState.reportId}::uuid FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM report_versions WHERE id = ${buildState.versionId}::uuid FOR UPDATE`);

      const freshCtx = await this.buildSnapshotContext(
        tx,
        orderId,
        buildState.version,
        buildState.contentSnapshot.correctionReason || null
      );
      const currentSetIds = freshCtx.includedSets.map((x: any) => x.resultSet.id);
      const currentPatientJson = JSON.stringify(freshCtx.orderRow.patientSnapshot || {});

      const drifted =
        JSON.stringify(currentSetIds) !== JSON.stringify(buildState.expectedResultSetIds) ||
        currentPatientJson !== buildState.patientSnapshotJson;

      if (drifted) {
        await tx
          .update(reportVersions)
          .set({
            state: 'failed',
            failureReason: 'Approved results or patient identity changed during rendering; please rebuild',
            updatedAt: new Date()
          })
          .where(eq(reportVersions.id, buildState.versionId));

        if (storedFileId) {
          await tx
            .update(storedFiles)
            .set({ status: 'failed', updatedAt: new Date() })
            .where(eq(storedFiles.id, storedFileId));
        }

        throw new HttpError(409, 'Approvals or patient identity changed during rendering; release aborted and marked failed');
      }

      const now = new Date();
      await tx
        .update(reportVersions)
        .set({
          state: 'released',
          fileId: storedFileId,
          releasedBy: userId,
          releasedAt: now,
          updatedAt: now
        })
        .where(eq(reportVersions.id, buildState.versionId));

      await tx.insert(auditLogs).values({
        staffId: userId,
        action: 'RELEASE_REPORT',
        entityType: 'report_version',
        entityId: buildState.versionId,
        details: {
          orderId,
          orderNumber: buildState.orderNumber,
          version: buildState.version,
          isPartial: buildState.contentSnapshot.isPartial,
          fileId: storedFileId,
          correctionReason: buildState.contentSnapshot.correctionReason || null
        }
      });
    });

    return this.getOrderReportDetails(orderId);
  }
}
