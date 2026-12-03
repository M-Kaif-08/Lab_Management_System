import { z } from 'zod';
import { PermissionEnum, RoleNameEnum } from './permissions.js';
import { FinancialPermissionEnum } from './billing.js';

// ---------------------------------------------------------------------------
// Lab policy settings (v0.5)
// ---------------------------------------------------------------------------

export const LabPolicySchema = z.object({
  allowSelfReview: z.boolean(),
  allowPartialReports: z.boolean(),
  requireFullPaymentForDelivery: z.boolean(),
  policiesConfirmedAt: z.string().nullable(),
  policiesConfirmedBy: z.string().uuid().nullable(),
  policiesConfirmedByName: z.string().nullable(),
  rowVersion: z.number().int().positive(),
  updatedAt: z.string(),
  updatedByName: z.string().nullable()
});
export type LabPolicy = z.infer<typeof LabPolicySchema>;

export const UpdateLabPolicySchema = z
  .object({
    allowSelfReview: z.boolean().optional(),
    allowPartialReports: z.boolean().optional(),
    requireFullPaymentForDelivery: z.boolean().optional(),
    expectedRowVersion: z.number().int().positive(),
    reason: z.string().trim().min(3).max(500),
    reconfirm: z.boolean().optional()
  })
  .refine(
    (value) =>
      value.allowSelfReview !== undefined ||
      value.allowPartialReports !== undefined ||
      value.requireFullPaymentForDelivery !== undefined,
    { message: 'At least one policy value must be supplied' }
  );
export type UpdateLabPolicy = z.infer<typeof UpdateLabPolicySchema>;

export const ConfirmLabPolicySchema = z.object({
  expectedRowVersion: z.number().int().positive(),
  note: z.string().trim().max(500).optional()
});
export type ConfirmLabPolicy = z.infer<typeof ConfirmLabPolicySchema>;

// ---------------------------------------------------------------------------
// Staff administration (v0.5)
// ---------------------------------------------------------------------------

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(100)
  .regex(/[A-Za-z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

export const StaffListItemSchema = z.object({
  id: z.string().uuid(),
  username: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  isActive: z.boolean(),
  roles: z.array(RoleNameEnum),
  permissions: z.array(PermissionEnum),
  financialPermissions: z.array(FinancialPermissionEnum),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type StaffListItem = z.infer<typeof StaffListItemSchema>;

export const StaffListQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  includeInactive: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((value) => value === true || value === 'true')
    .optional()
});
export type StaffListQuery = z.infer<typeof StaffListQuerySchema>;

export const CreateStaffSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(50)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may contain letters, numbers, dot, underscore or hyphen'),
  password: passwordSchema,
  fullName: z.string().trim().min(2).max(100),
  email: z.string().email().nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  roles: z.array(RoleNameEnum).min(1, 'Select at least one role'),
  isActive: z.boolean().optional()
});
export type CreateStaff = z.infer<typeof CreateStaffSchema>;

export const UpdateStaffSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100).optional(),
    email: z.string().email().nullable().optional(),
    phone: z.string().trim().max(30).nullable().optional(),
    roles: z.array(RoleNameEnum).min(1, 'Select at least one role').optional(),
    isActive: z.boolean().optional(),
    reason: z.string().trim().max(500).optional()
  })
  .refine(
    (value) =>
      value.fullName !== undefined ||
      value.email !== undefined ||
      value.phone !== undefined ||
      value.roles !== undefined ||
      value.isActive !== undefined,
    { message: 'No staff changes were supplied' }
  );
export type UpdateStaff = z.infer<typeof UpdateStaffSchema>;

export const ResetStaffPasswordSchema = z.object({
  newPassword: passwordSchema,
  reason: z.string().trim().max(500).optional()
});
export type ResetStaffPassword = z.infer<typeof ResetStaffPasswordSchema>;

// ---------------------------------------------------------------------------
// Audit search (v0.5)
// ---------------------------------------------------------------------------

export const AuditSearchQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  actorId: z.string().uuid().optional(),
  action: z.string().trim().max(100).optional(),
  entityType: z.string().trim().max(50).optional(),
  entityId: z.string().trim().max(50).optional(),
  outcome: z.enum(['success', 'failure']).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional()
});
export type AuditSearchQuery = z.infer<typeof AuditSearchQuerySchema>;

// ---------------------------------------------------------------------------
// Dashboard and financial summaries (v0.5)
// ---------------------------------------------------------------------------

export const DashboardQuerySchema = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
    .optional()
});
export type DashboardQuery = z.infer<typeof DashboardQuerySchema>;

export const FinancialSummaryQuerySchema = z.object({
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
    .optional()
});
export type FinancialSummaryQuery = z.infer<typeof FinancialSummaryQuerySchema>;
