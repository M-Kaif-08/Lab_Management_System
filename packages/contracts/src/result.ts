import { z } from 'zod';

export const ResultSetStateEnum = z.enum(['draft', 'submitted', 'rejected', 'approved']);
export type ResultSetState = z.infer<typeof ResultSetStateEnum>;

export const RangeFlagEnum = z.enum([
  'normal',
  'low',
  'high',
  'critical_low',
  'critical_high',
  'abnormal',
  'not_applicable'
]);
export type RangeFlag = z.infer<typeof RangeFlagEnum>;

export const ReviewDecisionEnum = z.enum(['approve', 'reject']);
export type ReviewDecision = z.infer<typeof ReviewDecisionEnum>;

export const ReportStateEnum = z.enum(['building', 'released', 'failed']);
export type ReportState = z.infer<typeof ReportStateEnum>;

export const SaveResultValueInputSchema = z.object({
  orderParameterId: z.string().uuid(),
  numericValue: z.number().finite().nullable().optional(),
  textValue: z.string().max(4000).nullable().optional(),
  choiceCode: z.string().max(100).nullable().optional(),
  comment: z.string().max(4000).nullable().optional()
});
export type SaveResultValueInput = z.infer<typeof SaveResultValueInputSchema>;

export const SaveDraftResultSchema = z.object({
  orderItemId: z.string().uuid(),
  sampleIds: z.array(z.string().uuid()).default([]),
  values: z.array(SaveResultValueInputSchema).default([]),
  technicianNotes: z.string().max(4000).nullable().optional(),
  rowVersion: z.number().int().positive().optional()
});
export type SaveDraftResult = z.infer<typeof SaveDraftResultSchema>;

export const SubmitResultSchema = z.object({
  sampleIds: z.array(z.string().uuid()).optional(),
  values: z.array(SaveResultValueInputSchema).optional(),
  technicianNotes: z.string().max(4000).nullable().optional(),
  rowVersion: z.number().int().positive().optional()
});
export type SubmitResult = z.infer<typeof SubmitResultSchema>;

export const ReviewDecisionSchema = z
  .object({
    decision: ReviewDecisionEnum,
    reason: z.string().max(4000).nullable().optional()
  })
  .refine((data) => data.decision === 'approve' || (data.reason && data.reason.trim().length >= 3), {
    message: 'A rejection reason (at least 3 characters) is required when rejecting results',
    path: ['reason']
  });
export type ReviewDecisionInput = z.infer<typeof ReviewDecisionSchema>;

export const AmendResultSchema = z.object({
  reason: z.string().trim().min(3, 'Amendment reason must be at least 3 characters').max(4000)
});
export type AmendResultInput = z.infer<typeof AmendResultSchema>;

export const PublishReportSchema = z.object({
  correctionReason: z.string().trim().max(4000).nullable().optional()
});
export type PublishReportInput = z.infer<typeof PublishReportSchema>;

export const CorrectOrderPatientSnapshotSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  gender: z.enum(['male', 'female', 'other']),
  dateOfBirth: z.string().nullable().optional(),
  age: z.string().max(50).nullable().optional(),
  phone: z.string().max(25).nullable().optional(),
  reason: z.string().trim().min(3).max(1000)
});
export type CorrectOrderPatientSnapshotInput = z.infer<typeof CorrectOrderPatientSnapshotSchema>;

export const ResultWorkQueueQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  query: z.string().optional(),
  state: z.enum(['pending_entry', 'draft', 'submitted', 'rejected', 'approved', 'all']).default('all')
});
export type ResultWorkQueueQuery = z.infer<typeof ResultWorkQueueQuerySchema>;

export const ReviewQueueQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  query: z.string().optional(),
  state: z.enum(['submitted', 'approved', 'rejected', 'all']).default('submitted')
});
export type ReviewQueueQuery = z.infer<typeof ReviewQueueQuerySchema>;

// Keep legacy exports referenced nowhere else just in case
export const ResultFlagEnum = z.enum([
  'NORMAL',
  'LOW',
  'HIGH',
  'CRITICAL_LOW',
  'CRITICAL_HIGH',
  'ABNORMAL'
]);
export type ResultFlag = z.infer<typeof ResultFlagEnum>;

export const ResultStatusEnum = z.enum(['draft', 'submitted', 'verified', 'rejected']);
export type ResultStatus = z.infer<typeof ResultStatusEnum>;
