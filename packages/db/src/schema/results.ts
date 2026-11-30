import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  bigint,
  numeric,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  type AnyPgColumn
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { orders, orderItems } from './orders.js';
import { samples } from './samples.js';
import { staffMembers } from './staff.js';

export const storedFiles = pgTable(
  'stored_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    storageKey: varchar('storage_key', { length: 255 }).notNull().unique(),
    mediaType: varchar('media_type', { length: 100 }).notNull(),
    byteSize: bigint('byte_size', { mode: 'number' }).notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    purpose: varchar('purpose', { length: 20 }).notNull(), // logo | report | receipt
    status: varchar('status', { length: 20 }).notNull().default('pending'), // pending | ready | failed
    createdBy: uuid('created_by')
      .notNull()
      .references(() => staffMembers.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    statusCreatedIdx: index('idx_stored_files_status_created').on(t.status, t.createdAt)
  })
);

export const resultSets = pgTable(
  'result_sets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id),
    revision: integer('revision').notNull(),
    previousRevisionId: uuid('previous_revision_id').references((): AnyPgColumn => resultSets.id),
    amendmentOfId: uuid('amendment_of_id').references((): AnyPgColumn => resultSets.id),
    state: varchar('state', { length: 20 }).notNull().default('draft'), // draft | submitted | rejected | approved
    enteredBy: uuid('entered_by')
      .notNull()
      .references(() => staffMembers.id),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
    submittedBy: uuid('submitted_by').references(() => staffMembers.id),
    amendmentReason: text('amendment_reason'),
    technicianNotes: text('technician_notes'),
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    itemRevisionUnique: uniqueIndex('uq_result_sets_item_revision').on(t.orderItemId, t.revision),
    prevRevisionUnique: uniqueIndex('uq_result_sets_prev_revision').on(t.previousRevisionId),
    oneInProgressUnique: uniqueIndex('uq_result_sets_one_in_progress')
      .on(t.orderItemId)
      .where(sql`${t.state} IN ('draft', 'submitted')`),
    itemStateRevIdx: index('idx_result_sets_item_state_rev').on(t.orderItemId, t.state, t.revision)
  })
);

export const resultValues = pgTable(
  'result_values',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    resultSetId: uuid('result_set_id')
      .notNull()
      .references(() => resultSets.id, { onDelete: 'cascade' }),
    orderParameterId: uuid('order_parameter_id').notNull(),
    parameterName: varchar('parameter_name', { length: 150 }).notNull(),
    resultType: varchar('result_type', { length: 20 }).notNull(),
    numericValue: numeric('numeric_value', { precision: 24, scale: 8 }),
    textValue: text('text_value'),
    choiceCode: varchar('choice_code', { length: 100 }),
    comment: text('comment'),
    unitSnapshot: varchar('unit_snapshot', { length: 100 }),
    appliedRange: jsonb('applied_range').notNull().default({}),
    rangeFlag: varchar('range_flag', { length: 30 }).notNull().default('not_applicable'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    setParamUnique: uniqueIndex('uq_result_values_set_param').on(t.resultSetId, t.orderParameterId),
    paramIdx: index('idx_result_values_param').on(t.orderParameterId)
  })
);

export const resultSamples = pgTable(
  'result_samples',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    resultSetId: uuid('result_set_id')
      .notNull()
      .references(() => resultSets.id, { onDelete: 'cascade' }),
    sampleId: uuid('sample_id')
      .notNull()
      .references(() => samples.id),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    setSampleUnique: uniqueIndex('uq_result_samples_set_sample').on(t.resultSetId, t.sampleId),
    sampleIdx: index('idx_result_samples_sample').on(t.sampleId)
  })
);

export const reviewEvents = pgTable(
  'review_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    resultSetId: uuid('result_set_id')
      .notNull()
      .unique()
      .references(() => resultSets.id, { onDelete: 'cascade' }),
    reviewerId: uuid('reviewer_id')
      .notNull()
      .references(() => staffMembers.id),
    decision: varchar('decision', { length: 20 }).notNull(), // approve | reject
    reason: text('reason'),
    decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    reviewerDecidedIdx: index('idx_review_events_reviewer_decided').on(t.reviewerId, t.decidedAt)
  })
);

export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id')
    .notNull()
    .unique()
    .references(() => orders.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const reportVersions = pgTable(
  'report_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .notNull()
      .references(() => reports.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    previousVersionId: uuid('previous_version_id').references((): AnyPgColumn => reportVersions.id),
    state: varchar('state', { length: 20 }).notNull().default('building'), // building | released | failed
    isPartial: boolean('is_partial').notNull().default(false),
    correctionReason: text('correction_reason'),
    contentSnapshot: jsonb('content_snapshot').notNull(),
    fileId: uuid('file_id')
      .unique()
      .references(() => storedFiles.id),
    requestedBy: uuid('requested_by')
      .notNull()
      .references(() => staffMembers.id),
    releasedBy: uuid('released_by').references(() => staffMembers.id),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    failureReason: text('failure_reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    reportVersionUnique: uniqueIndex('uq_report_versions_report_version').on(t.reportId, t.version),
    reportStateVerIdx: index('idx_report_versions_state_ver').on(t.reportId, t.state, t.version)
  })
);

export const reportResults = pgTable(
  'report_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportVersionId: uuid('report_version_id')
      .notNull()
      .references(() => reportVersions.id, { onDelete: 'cascade' }),
    resultSetId: uuid('result_set_id')
      .notNull()
      .references(() => resultSets.id),
    position: integer('position').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    verSetUnique: uniqueIndex('uq_report_results_ver_set').on(t.reportVersionId, t.resultSetId),
    verPosUnique: uniqueIndex('uq_report_results_ver_pos').on(t.reportVersionId, t.position),
    setIdx: index('idx_report_results_set').on(t.resultSetId)
  })
);
