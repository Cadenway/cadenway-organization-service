import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The state of the audit log, one row written by the migration that creates the log
 * (`migrations/0016_audit_log.sql`). It belongs to no organization, so it has no policy.
 *
 * - `started_at`, never changed: the stable cutoff of the release, before which no fact of another
 *   service is recorded ("Entries start with the release of organization-service that records
 *   them; the log holds nothing from before", `openapi/public/organizations.yaml`).
 * - `purge_after_organization_id`: where the next run of the purge resumes, after the last
 *   organization the previous one handled (`null`: from the first), so every organization is
 *   reached in turn whatever the backlog of another.
 * - `forget_after_user_id`: where the erasure of deleted accounts resumes in the user directory,
 *   after the last entry it examined (`null`: from the first), so each run reads a bounded window.
 */
export const auditLogStates = pgTable(
  'audit_log_states',
  {
    id: smallint('id').primaryKey().default(1),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    purgeAfterOrganizationId: uuid('purge_after_organization_id'),
    forgetAfterUserId: uuid('forget_after_user_id'),
  },
  (table) => [check('audit_log_states_single_row_check', sql`${table.id} = 1`)],
);
