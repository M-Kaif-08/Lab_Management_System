import {
  db,
  orders,
  orderItems,
  patients,
  tests,
  testParameters,
  referenceRanges,
  panels,
  panelItems,
  samples,
  sampleItems,
  sampleEvents,
  resultSets,
  auditLogs,
  numberCounters
} from '@lab/db';
import { eq, or, ilike, desc, count, inArray, and, sql } from 'drizzle-orm';
import { CreateOrder, OrderSearchQuery, CancelOrder, CorrectOrderPatientSnapshotInput } from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';

export class OrdersService {
  private static periodPrefix(date: Date): string {
    return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  /**
   * Atomically reserve the next value for a sequence period. A single
   * INSERT ... ON CONFLICT DO UPDATE statement means concurrent bookings
   * never read the same sequence value (unlike the old COUNT(*) approach).
   */
  private static async nextSequence(kind: string, period: string): Promise<number> {
    const [row] = await db
      .insert(numberCounters)
      .values({ kind, period, nextValue: 1 })
      .onConflictDoUpdate({
        target: [numberCounters.kind, numberCounters.period],
        set: { nextValue: sql`${numberCounters.nextValue} + 1` }
      })
      .returning({ value: numberCounters.nextValue });
    return Number(row.value);
  }

  static async generateOrderNumber(): Promise<string> {
    const period = this.periodPrefix(new Date());
    const seq = (await this.nextSequence('order', period)).toString().padStart(4, '0');
    return `ORD-${period}-${seq}`;
  }

  static async generateSampleBarcode(prefix: string = 'SMP'): Promise<string> {
    const period = this.periodPrefix(new Date());
    const seq = (await this.nextSequence('sample_barcode', period)).toString().padStart(4, '0');
    return `${prefix}-${period}-${seq}`;
  }

  static async createOrder(data: CreateOrder, createdByUserId: string) {
    // 1. Fetch Patient
    const [patient] = await db.select().from(patients).where(eq(patients.id, data.patientId)).limit(1);
    if (!patient) throw new Error('Patient not found');

    const patientSnapshot = {
      patientNumber: patient.mrn,
      fullName: patient.fullName,
      gender: patient.gender,
      age: patient.ageYears ? `${patient.ageYears} yrs` : undefined,
      dateOfBirth: patient.dateOfBirth
        ? typeof patient.dateOfBirth === 'string'
          ? patient.dateOfBirth
          : (patient.dateOfBirth as any).toISOString().split('T')[0]
        : null,
      phone: patient.phone
    };

    // 2. Resolve Tests to book (individual tests + tests inside panels)
    interface TestToBook {
      testId: string;
      panelId?: string;
      panelName?: string;
    }
    const itemsToBook: TestToBook[] = [];

    // Add standalone tests
    for (const testId of data.testIds || []) {
      itemsToBook.push({ testId });
    }

    // Expand panels into individual tests
    for (const panelId of data.panelIds || []) {
      const [panel] = await db.select().from(panels).where(eq(panels.id, panelId)).limit(1);
      if (panel) {
        const pItems = await db.select().from(panelItems).where(eq(panelItems.panelId, panel.id));
        for (const pi of pItems) {
          itemsToBook.push({ testId: pi.testId, panelId: panel.id, panelName: panel.name });
        }
      }
    }

    if (itemsToBook.length === 0) {
      throw new Error('No valid tests selected');
    }

    // 3. Fetch test catalog definitions, parameters, and ranges
    const allTestIds = itemsToBook.map((i) => i.testId);
    const catalogTests = await db.select().from(tests).where(inArray(tests.id, allTestIds));
    const catalogParams = await db.select().from(testParameters).where(inArray(testParameters.testId, allTestIds));
    const paramIds = catalogParams.map((p) => p.id);
    const catalogRanges = paramIds.length > 0 ? await db.select().from(referenceRanges).where(inArray(referenceRanges.parameterId, paramIds)) : [];

    // Calculate total price
    let totalAmount = 0;
    const testMap = new Map(catalogTests.map((t) => [t.id, t]));

    for (const item of itemsToBook) {
      const t = testMap.get(item.testId);
      if (t) totalAmount += Number(t.price);
    }

    const orderNumber = await this.generateOrderNumber();

    // 4. Insert Order
    const [createdOrder] = await db
      .insert(orders)
      .values({
        orderNumber,
        patientId: patient.id,
        patientSnapshot,
        createdBy: createdByUserId,
        status: 'pending_sample',
        referringDoctor: data.referringDoctor,
        clinicalNotes: data.clinicalNotes,
        totalAmount: totalAmount.toFixed(2),
        paidAmount: '0.00'
      })
      .returning();

    // 5. Insert Order Items with parameter snapshots
    const createdOrderItems: any[] = [];
    for (const item of itemsToBook) {
      const testDef = testMap.get(item.testId);
      if (!testDef) continue;

      const testParams = catalogParams.filter((p) => p.testId === testDef.id);
      const paramsSnapshot = testParams.map((p) => ({
        parameterId: p.id,
        name: p.name,
        unit: p.unit,
        resultType: p.resultType,
        ranges: catalogRanges.filter((r) => r.parameterId === p.id)
      }));

      const [orderItem] = await db
        .insert(orderItems)
        .values({
          orderId: createdOrder.id,
          testId: testDef.id,
          panelId: item.panelId,
          testCode: testDef.code,
          testName: testDef.name,
          sampleType: testDef.sampleType,
          priceAtOrder: Number(testDef.price).toFixed(2),
          parametersSnapshot: paramsSnapshot,
          status: 'pending'
        })
        .returning();

      createdOrderItems.push(orderItem);
    }

    // 6. Group by sampleType to create pending samples
    const sampleTypeGroups = new Map<string, typeof createdOrderItems>();
    for (const oi of createdOrderItems) {
      const st = oi.sampleType || 'Default';
      const existing = sampleTypeGroups.get(st) || [];
      existing.push(oi);
      sampleTypeGroups.set(st, existing);
    }

    let sampleCounter = 0;
    for (const [sampleType, linkedItems] of sampleTypeGroups.entries()) {
      sampleCounter++;
      const barcode = await this.generateSampleBarcode(`SMP-${sampleCounter}`);

      const [sampleRecord] = await db
        .insert(samples)
        .values({
          barcode,
          orderId: createdOrder.id,
          sampleType,
          status: 'pending'
        })
        .returning();

      // Link sample to order items
      for (const item of linkedItems) {
        await db.insert(sampleItems).values({
          sampleId: sampleRecord.id,
          orderItemId: item.id
        }).onConflictDoNothing();
      }

      // Record initial event
      await db.insert(sampleEvents).values({
        sampleId: sampleRecord.id,
        fromStatus: null,
        toStatus: 'pending',
        actorId: createdByUserId,
        notes: `Sample generated automatically upon order booking for ${sampleType}`
      });
    }

    return this.getOrderById(createdOrder.id);
  }

  static async searchOrders(query: OrderSearchQuery) {
    const offset = (query.page - 1) * query.limit;
    const conditions = [];

    if (query.query) {
      conditions.push(
        or(
          ilike(orders.orderNumber, `%${query.query}%`),
          ilike(orders.referringDoctor, `%${query.query}%`),
          ilike(patients.fullName, `%${query.query}%`),
          ilike(patients.mrn, `%${query.query}%`)
        )
      );
    }

    if (query.status) {
      conditions.push(eq(orders.status, query.status));
    }

    const whereCondition = conditions.length > 0 ? and(...conditions) : undefined;

    const orderList = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        patientId: orders.patientId,
        patientSnapshot: orders.patientSnapshot,
        status: orders.status,
        referringDoctor: orders.referringDoctor,
        clinicalNotes: orders.clinicalNotes,
        totalAmount: orders.totalAmount,
        paidAmount: orders.paidAmount,
        cancelledAt: orders.cancelledAt,
        cancellationReason: orders.cancellationReason,
        createdAt: orders.createdAt,
        patientName: patients.fullName,
        patientMrn: patients.mrn
      })
      .from(orders)
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .where(whereCondition)
      .orderBy(desc(orders.createdAt))
      .limit(query.limit)
      .offset(offset);

    const [totalResult] = await db
      .select({ total: count() })
      .from(orders)
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .where(whereCondition);

    return {
      items: orderList.map((o) => ({
        ...o,
        totalAmount: Number(o.totalAmount),
        paidAmount: Number(o.paidAmount),
        createdAt: o.createdAt.toISOString()
      })),
      total: Number(totalResult?.total || 0),
      page: query.page,
      limit: query.limit
    };
  }

  static async getOrderById(id: string) {
    const [order] = await db
      .select({
        id: orders.id,
        orderNumber: orders.orderNumber,
        patientId: orders.patientId,
        patientSnapshot: orders.patientSnapshot,
        status: orders.status,
        referringDoctor: orders.referringDoctor,
        clinicalNotes: orders.clinicalNotes,
        totalAmount: orders.totalAmount,
        paidAmount: orders.paidAmount,
        cancelledAt: orders.cancelledAt,
        cancellationReason: orders.cancellationReason,
        createdAt: orders.createdAt,
        patientName: patients.fullName,
        patientMrn: patients.mrn,
        patientPhone: patients.phone
      })
      .from(orders)
      .innerJoin(patients, eq(orders.patientId, patients.id))
      .where(eq(orders.id, id))
      .limit(1);

    if (!order) throw new Error('Order not found');

    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
    const orderSamples = await db.select().from(samples).where(eq(samples.orderId, order.id));

    return {
      ...order,
      totalAmount: Number(order.totalAmount),
      paidAmount: Number(order.paidAmount),
      createdAt: order.createdAt.toISOString(),
      items: items.map((i) => ({
        ...i,
        priceAtOrder: Number(i.priceAtOrder)
      })),
      samples: orderSamples
    };
  }

  static async cancelOrder(id: string, cancelData: CancelOrder, cancelledByUserId: string) {
    const [order] = await db.select().from(orders).where(eq(orders.id, id)).limit(1);
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === 'cancelled') throw new HttpError(400, 'Order is already cancelled');

    // v0.3 rule: block cancellation after any result submission or approval
    const items = await db.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.orderId, id));
    const itemIds = items.map((i) => i.id);
    if (itemIds.length > 0) {
      const sets = await db
        .select({ state: resultSets.state })
        .from(resultSets)
        .where(inArray(resultSets.orderItemId, itemIds));
      const hasSubmittedOrApproved = sets.some((s) => s.state === 'submitted' || s.state === 'approved' || s.state === 'rejected');
      if (hasSubmittedOrApproved) {
        throw new HttpError(409, 'Order cannot be cancelled after results have been submitted');
      }
    }

    const [updated] = await db
      .update(orders)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: cancelData.reason,
        updatedAt: new Date()
      })
      .where(eq(orders.id, id))
      .returning();

    // Cancel all pending items
    await db
      .update(orderItems)
      .set({ status: 'cancelled' })
      .where(eq(orderItems.orderId, id));

    return this.getOrderById(updated.id);
  }

  static async correctPatientSnapshot(orderId: string, data: CorrectOrderPatientSnapshotInput, actorId: string) {
    const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === 'cancelled') throw new HttpError(400, 'Cannot update patient identity on a cancelled order');

    const prevSnapshot: any = order.patientSnapshot || {};
    const originalSnapshot = prevSnapshot.originalSnapshot || {
      patientNumber: prevSnapshot.patientNumber,
      fullName: prevSnapshot.fullName,
      gender: prevSnapshot.gender,
      dateOfBirth: prevSnapshot.dateOfBirth ?? null,
      age: prevSnapshot.age ?? null,
      phone: prevSnapshot.phone ?? null
    };

    const nextSnapshot = {
      ...prevSnapshot,
      fullName: data.fullName,
      gender: data.gender,
      dateOfBirth: data.dateOfBirth ?? prevSnapshot.dateOfBirth ?? null,
      age: data.age ?? prevSnapshot.age ?? null,
      phone: data.phone ?? prevSnapshot.phone ?? null,
      correctionReason: data.reason,
      originalSnapshot
    };

    await db.transaction(async (tx) => {
      await tx
        .update(orders)
        .set({
          patientSnapshot: nextSnapshot,
          updatedAt: new Date()
        })
        .where(eq(orders.id, orderId));

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'CORRECT_ORDER_PATIENT_SNAPSHOT',
        entityType: 'order',
        entityId: orderId,
        details: {
          orderNumber: order.orderNumber,
          reason: data.reason,
          before: originalSnapshot,
          after: {
            fullName: nextSnapshot.fullName,
            gender: nextSnapshot.gender,
            dateOfBirth: nextSnapshot.dateOfBirth,
            age: nextSnapshot.age,
            phone: nextSnapshot.phone
          }
        }
      });
    });

    return this.getOrderById(orderId);
  }
}
