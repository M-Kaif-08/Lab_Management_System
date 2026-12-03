import { Request, Response, NextFunction } from 'express';
import { db, auditLogs, staffMembers } from '@lab/db';
import { and, count, desc, eq, gte, lte } from 'drizzle-orm';
import { AuditSearchQuery } from '@lab/contracts';

export class AuditController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const query = req.query as unknown as AuditSearchQuery;
      const page = query.page;
      const limit = query.limit;
      const offset = (page - 1) * limit;

      const conditions: any[] = [];
      if (query.actorId) conditions.push(eq(auditLogs.staffId, query.actorId));
      if (query.action) conditions.push(eq(auditLogs.action, query.action));
      if (query.entityType) conditions.push(eq(auditLogs.entityType, query.entityType));
      if (query.entityId) conditions.push(eq(auditLogs.entityId, query.entityId));
      if (query.outcome) conditions.push(eq(auditLogs.outcome, query.outcome));
      if (query.from) conditions.push(gte(auditLogs.createdAt, new Date(query.from)));
      if (query.to) conditions.push(lte(auditLogs.createdAt, new Date(query.to)));

      const where = conditions.length > 0 ? and(...conditions) : undefined;

      const items = await db
        .select({
          id: auditLogs.id,
          staffId: auditLogs.staffId,
          actorName: staffMembers.fullName,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          details: auditLogs.details,
          outcome: auditLogs.outcome,
          ipAddress: auditLogs.ipAddress,
          createdAt: auditLogs.createdAt
        })
        .from(auditLogs)
        .leftJoin(staffMembers, eq(auditLogs.staffId, staffMembers.id))
        .where(where)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(limit)
        .offset(offset);

      const [totalResult] = await db.select({ total: count() }).from(auditLogs).where(where);

      res.json({
        items: items.map((item) => ({
          ...item,
          createdAt: item.createdAt.toISOString()
        })),
        total: Number(totalResult?.total || 0),
        page,
        limit
      });
    } catch (error) {
      next(error);
    }
  }
}
