import { pgTable, varchar, bigint, primaryKey } from 'drizzle-orm/pg-core';

/**
 * Atomic monotonic counters used to issue human-readable identifiers
 * (order numbers, sample barcodes, receipt numbers).
 *
 * `kind` names the sequence and `period` scopes it (e.g. the YYYYMM of issue)
 * so sequences reset naturally without COUNT(*) races.
 */
export const numberCounters = pgTable(
  'number_counters',
  {
    kind: varchar('kind', { length: 30 }).notNull(),
    period: varchar('period', { length: 30 }).notNull().default('all'),
    nextValue: bigint('next_value', { mode: 'number' }).notNull().default(1)
  },
  (t) => ({
    pk: primaryKey({ columns: [t.kind, t.period] })
  })
);
