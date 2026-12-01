import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, timestamp } from 'drizzle-orm/pg-core';

/**
 * When the audit log started, one row written by the migration that creates the log
 * (`migrations/0016_audit_log.sql`) and never changed: the stable cutoff of the release, before
 * which no fact of another service is recorded ("Entries start with the release of
 * organization-service that records them; the log holds nothing from before",
 * `openapi/public/organizations.yaml`). It belongs to no organization, so it has no policy.
 */
export const auditLogStarts = pgTable(
  'audit_log_starts',
  {
    id: smallint('id').primaryKey().default(1),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('audit_log_starts_single_row_check', sql`${table.id} = 1`)],
);
