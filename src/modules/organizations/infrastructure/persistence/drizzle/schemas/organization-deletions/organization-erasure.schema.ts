import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Constant organizationErasures
 *
 * @description
 * Table `organization_erasures`: the durable erasure work of each organization deleted for good,
 * recorded in the transaction of its final deletion, so a crash after that commit loses none. A run
 * claims one row whose lease is free (`claimed_until`), erases the rows of the organization in
 * bounded batches and marks it `completed_at`; another run resumes it once the lease lapses. It
 * outlives the organization, so it has no foreign key and no policy: system transactions only.
 */
export const organizationErasures = pgTable(
  'organization_erasures',
  {
    organizationId: uuid('organization_id').primaryKey(),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
    claimedUntil: timestamp('claimed_until', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('organization_erasures_pending_index')
      .on(table.recordedAt, table.organizationId)
      .where(sql`${table.completedAt} is null`),
    check('organization_erasures_attempts_check', sql`${table.attempts} >= 0`),
  ],
);
