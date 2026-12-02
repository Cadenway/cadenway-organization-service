import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import type { OrganizationDeletionStatus } from '../../../../../domain/value-objects/organization-deletions/organization-deletion-status.value-object.js';
import { organizations } from '../organizations/organization.schema.js';

/**
 * Constant organizationDeletions
 *
 * @description
 * Table `organization_deletions`: the deletions of the organizations their owners scheduled, kept
 * after their end until the organization is erased. At most one `pending` per organization
 * (partial unique index), the row a cancellation and the final deletion serialize on. The final
 * deletion claims the due ones by `organization_deletions_due_index`; the owner lists theirs
 * across organizations by `organization_deletions_owner_pending_index`.
 */
export const organizationDeletions = pgTable(
  'organization_deletions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    ownerUserId: uuid('owner_user_id').notNull(),
    status: text('status').$type<OrganizationDeletionStatus>().notNull(),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    deleteAt: timestamp('delete_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('organization_deletions_organization_pending_unique')
      .on(table.organizationId)
      .where(sql`${table.status} = 'pending'`),
    index('organization_deletions_due_index')
      .on(table.deleteAt, table.id)
      .where(sql`${table.status} = 'pending'`),
    index('organization_deletions_owner_pending_index')
      .on(table.ownerUserId, table.deleteAt, table.id)
      .where(sql`${table.status} = 'pending'`),
    index('organization_deletions_organization_index').on(table.organizationId),
    check(
      'organization_deletions_status_check',
      sql`${table.status} in ('pending', 'cancelled', 'completed')`,
    ),
    check(
      'organization_deletions_ended_check',
      sql`(${table.status} = 'pending') = (${table.endedAt} is null)`,
    ),
    check('organization_deletions_delete_at_check', sql`${table.deleteAt} > ${table.scheduledAt}`),
    organizationPolicy('organization_deletions_organization_isolation'),
  ],
);
