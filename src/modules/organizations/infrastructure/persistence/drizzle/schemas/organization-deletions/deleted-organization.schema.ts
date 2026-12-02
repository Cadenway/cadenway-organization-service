import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * Constant deletedOrganizations
 *
 * @description
 * Table `deleted_organizations`: the tombstone of each organization deleted for good, written in
 * the transaction that ends its deletion and appends its `organization.deleted.v1`, and never
 * removed. It holds the id, the deletion time (the `occurredAt` of the event), the owner at that
 * time, the name and the final deletion sequence (`DeletedOrganization` of
 * `openapi/internal/organization-service.yaml`). `GET /internal/v1/deleted-organizations` reads it
 * by `deleted_organizations_deleted_index`. It outlives the organization, so it has no foreign key
 * and no policy: only system transactions read or write it.
 */
export const deletedOrganizations = pgTable(
  'deleted_organizations',
  {
    organizationId: uuid('organization_id').primaryKey(),
    deletionId: uuid('deletion_id').notNull(),
    deletionSequence: integer('deletion_sequence'),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).notNull(),
    ownerUserId: uuid('owner_user_id').notNull(),
    name: text('name').notNull(),
  },
  (table) => [
    index('deleted_organizations_deleted_index').on(table.deletedAt, table.organizationId),
    check('deleted_organizations_name_check', sql`char_length(${table.name}) between 1 and 120`),
  ],
);
