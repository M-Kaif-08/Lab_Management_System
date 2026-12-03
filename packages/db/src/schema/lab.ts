import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  boolean,
  bigint,
  check
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { staffMembers } from './staff.js';

export const labProfiles = pgTable('lab_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 100 }).notNull(),
  tagline: varchar('tagline', { length: 150 }),
  logoUrl: text('logo_url'),
  logoFileId: uuid('logo_file_id'),
  phone: varchar('phone', { length: 30 }).notNull(),
  email: varchar('email', { length: 100 }),
  address: varchar('address', { length: 255 }).notNull(),
  city: varchar('city', { length: 50 }).notNull(),
  country: varchar('country', { length: 50 }).notNull().default('Pakistan'),
  timezone: varchar('timezone', { length: 50 }).notNull().default('Asia/Karachi'),
  currency: varchar('currency', { length: 10 }).notNull().default('PKR'),
  reportHeader: text('report_header'),
  reportFooter: text('report_footer'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

/**
 * Single-row policy configuration for the installation. The `singleton`
 * column keeps accidental duplicate rows out of the table. Policy values are
 * edited only through the version-checked settings API and every change is
 * audited.
 */
export const labSettings = pgTable(
  'lab_settings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    singleton: boolean('singleton').notNull().default(true).unique(),
    allowSelfReview: boolean('allow_self_review').notNull().default(false),
    allowPartialReports: boolean('allow_partial_reports').notNull().default(true),
    requireFullPaymentForDelivery: boolean('require_full_payment_for_delivery').notNull().default(false),
    policiesConfirmedAt: timestamp('policies_confirmed_at', { withTimezone: true }),
    policiesConfirmedBy: uuid('policies_confirmed_by').references(() => staffMembers.id),
    rowVersion: bigint('row_version', { mode: 'number' }).notNull().default(1),
    updatedBy: uuid('updated_by').references(() => staffMembers.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
  },
  (t) => ({
    rowVersionCheck: check('chk_lab_settings_row_version', sql`${t.rowVersion} > 0`),
    confirmationCheck: check(
      'chk_lab_settings_confirmation_pair',
      sql`(${t.policiesConfirmedAt} IS NULL) = (${t.policiesConfirmedBy} IS NULL)`
    )
  })
);
