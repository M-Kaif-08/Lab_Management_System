import {
  db,
  staffMembers,
  staffRoles,
  roles,
  rolePermissions,
  permissions,
  staffPermissions,
  auditLogs
} from '@lab/db';
import { and, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import argon2 from 'argon2';
import {
  CreateStaff,
  FinancialPermission,
  Permission,
  ResetStaffPassword,
  RoleName,
  StaffListQuery,
  StaffListItem,
  UpdateStaff
} from '@lab/contracts';
import { HttpError } from '../../middlewares/errorHandler.js';

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function normalizeOptional(value: string | null | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

async function roleIdMap(): Promise<Map<string, string>> {
  const rows = await db.select({ id: roles.id, name: roles.name }).from(roles);
  return new Map(rows.map((row) => [row.name, row.id]));
}

async function assertRolesExist(roleNames: RoleName[]) {
  const map = await roleIdMap();
  const missing = roleNames.filter((name) => !map.has(name));
  if (missing.length > 0) {
    throw new HttpError(400, `Unknown role(s): ${missing.join(', ')}`);
  }
  return map;
}

async function listStaffItems(rows: Array<typeof staffMembers.$inferSelect>): Promise<StaffListItem[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);

  const [roleRows, permissionRows, grantRows] = await Promise.all([
    db
      .select({ staffId: staffRoles.staffId, roleName: roles.name })
      .from(staffRoles)
      .innerJoin(roles, eq(staffRoles.roleId, roles.id))
      .where(inArray(staffRoles.staffId, ids)),
    db
      .select({ staffId: staffRoles.staffId, code: permissions.code })
      .from(staffRoles)
      .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(inArray(staffRoles.staffId, ids)),
    db
      .select({ staffId: staffPermissions.staffId, permission: staffPermissions.permission })
      .from(staffPermissions)
      .where(inArray(staffPermissions.staffId, ids))
  ]);

  const rolesByStaff = new Map<string, RoleName[]>();
  for (const row of roleRows) {
    const list = rolesByStaff.get(row.staffId) || [];
    list.push(row.roleName as RoleName);
    rolesByStaff.set(row.staffId, list);
  }

  const permissionsByStaff = new Map<string, Permission[]>();
  for (const row of permissionRows) {
    const list = permissionsByStaff.get(row.staffId) || [];
    list.push(row.code as Permission);
    permissionsByStaff.set(row.staffId, list);
  }

  const grantsByStaff = new Map<string, FinancialPermission[]>();
  for (const row of grantRows) {
    const list = grantsByStaff.get(row.staffId) || [];
    list.push(row.permission as FinancialPermission);
    grantsByStaff.set(row.staffId, list);
  }

  return rows.map((row) => ({
    id: row.id,
    username: row.username,
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    isActive: row.isActive,
    roles: Array.from(new Set(rolesByStaff.get(row.id) || [])),
    permissions: Array.from(new Set(permissionsByStaff.get(row.id) || [])),
    financialPermissions: Array.from(new Set(grantsByStaff.get(row.id) || [])),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt)
  }));
}

async function countOtherActiveAdmins(excludeStaffId: string): Promise<number> {
  const result: any = await db.execute(sql`
    SELECT COUNT(DISTINCT sm.id)::int AS total
    FROM staff_members sm
    JOIN staff_roles sr ON sr.staff_id = sm.id
    JOIN roles r ON r.id = sr.role_id
    WHERE r.name = 'lab_administrator'
      AND sm.is_active = TRUE
      AND sm.id <> ${excludeStaffId}::uuid
  `);
  return Number(result?.rows?.[0]?.total || 0);
}

export class UsersService {
  static async listRoles() {
    const rows = await db.select().from(roles).orderBy(roles.name);
    return rows.map((row) => ({
      name: row.name as RoleName,
      description: row.description
    }));
  }

  static async list(query: StaffListQuery): Promise<StaffListItem[]> {
    const conditions: any[] = [];
    if (!query.includeInactive) conditions.push(eq(staffMembers.isActive, true));
    if (query.query) {
      const like = `%${query.query}%`;
      conditions.push(
        or(
          ilike(staffMembers.username, like),
          ilike(staffMembers.fullName, like),
          ilike(staffMembers.email, like)
        )
      );
    }

    const rows = await db
      .select()
      .from(staffMembers)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(staffMembers.fullName);

    return listStaffItems(rows);
  }

  static async create(input: CreateStaff, actorId: string): Promise<StaffListItem> {
    const roleMap = await assertRolesExist(input.roles);

    const [existing] = await db
      .select({ id: staffMembers.id })
      .from(staffMembers)
      .where(eq(staffMembers.username, input.username))
      .limit(1);
    if (existing) throw new HttpError(409, 'That username is already in use');

    const passwordHash = await argon2.hash(input.password);
    const created = await db.transaction(async (tx) => {
      const [staff] = await tx
        .insert(staffMembers)
        .values({
          username: input.username,
          passwordHash,
          fullName: input.fullName.trim(),
          email: normalizeOptional(input.email),
          phone: normalizeOptional(input.phone),
          isActive: input.isActive !== false
        })
        .returning();

      for (const roleName of input.roles) {
        await tx.insert(staffRoles).values({
          staffId: staff.id,
          roleId: roleMap.get(roleName)!
        });
      }

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'staff.create',
        entityType: 'staff_member',
        entityId: staff.id,
        outcome: 'success',
        details: {
          username: staff.username,
          fullName: staff.fullName,
          roles: input.roles,
          isActive: staff.isActive
        }
      });

      return staff;
    });

    const [item] = await listStaffItems([created]);
    return item;
  }

  static async update(staffId: string, input: UpdateStaff, actorId: string): Promise<StaffListItem> {
    const roleMap = input.roles ? await assertRolesExist(input.roles) : null;

    const updated = await db.transaction(async (tx) => {
      const [staff] = await tx
        .select()
        .from(staffMembers)
        .where(eq(staffMembers.id, staffId))
        .for('update')
        .limit(1);
      if (!staff) throw new HttpError(404, 'Staff member not found');

      const currentRoles = await tx
        .select({ name: roles.name })
        .from(staffRoles)
        .innerJoin(roles, eq(staffRoles.roleId, roles.id))
        .where(eq(staffRoles.staffId, staffId));
      const currentRoleNames = currentRoles.map((row) => row.name as RoleName);
      const wasAdmin = currentRoleNames.includes('lab_administrator');
      const willBeAdmin = input.roles
        ? input.roles.includes('lab_administrator')
        : wasAdmin;
      const willBeActive = input.isActive !== undefined ? input.isActive : staff.isActive;

      if (wasAdmin && (!willBeAdmin || !willBeActive)) {
        const others = await countOtherActiveAdmins(staffId);
        if (others === 0) {
          throw new HttpError(
            409,
            'At least one active lab administrator must remain. Assign the role to another active staff member first.'
          );
        }
      }

      const rolesChanged =
        input.roles !== undefined &&
        (input.roles.length !== currentRoleNames.length ||
          input.roles.some((role) => !currentRoleNames.includes(role)));
      const activationChanged = willBeActive !== staff.isActive;
      const bumpToken = rolesChanged || activationChanged;

      const [next] = await tx
        .update(staffMembers)
        .set({
          fullName: input.fullName !== undefined ? input.fullName.trim() : staff.fullName,
          email: input.email !== undefined ? normalizeOptional(input.email) : staff.email,
          phone: input.phone !== undefined ? normalizeOptional(input.phone) : staff.phone,
          isActive: willBeActive,
          tokenVersion: bumpToken ? staff.tokenVersion + 1 : staff.tokenVersion,
          updatedAt: new Date()
        })
        .where(eq(staffMembers.id, staffId))
        .returning();

      if (roleMap && input.roles) {
        await tx.delete(staffRoles).where(eq(staffRoles.staffId, staffId));
        for (const roleName of input.roles) {
          await tx.insert(staffRoles).values({
            staffId,
            roleId: roleMap.get(roleName)!
          });
        }
      }

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'staff.update',
        entityType: 'staff_member',
        entityId: staffId,
        outcome: 'success',
        details: {
          reason: input.reason || null,
          before: {
            fullName: staff.fullName,
            email: staff.email,
            phone: staff.phone,
            isActive: staff.isActive,
            roles: currentRoleNames
          },
          after: {
            fullName: next.fullName,
            email: next.email,
            phone: next.phone,
            isActive: next.isActive,
            roles: input.roles || currentRoleNames
          },
          sessionsInvalidated: bumpToken
        }
      });

      return next;
    });

    const [item] = await listStaffItems([updated]);
    return item;
  }

  static async resetPassword(
    staffId: string,
    input: ResetStaffPassword,
    actorId: string
  ): Promise<{ id: string; reset: true; sessionsInvalidated: true }> {
    const passwordHash = await argon2.hash(input.newPassword);

    await db.transaction(async (tx) => {
      const [staff] = await tx
        .select()
        .from(staffMembers)
        .where(eq(staffMembers.id, staffId))
        .for('update')
        .limit(1);
      if (!staff) throw new HttpError(404, 'Staff member not found');

      await tx
        .update(staffMembers)
        .set({
          passwordHash,
          tokenVersion: staff.tokenVersion + 1,
          updatedAt: new Date()
        })
        .where(eq(staffMembers.id, staffId));

      await tx.insert(auditLogs).values({
        staffId: actorId,
        action: 'staff.password.reset',
        entityType: 'staff_member',
        entityId: staffId,
        outcome: 'success',
        details: {
          targetUsername: staff.username,
          reason: input.reason || null,
          sessionsInvalidated: true
        }
      });
    });

    return { id: staffId, reset: true, sessionsInvalidated: true };
  }
}
