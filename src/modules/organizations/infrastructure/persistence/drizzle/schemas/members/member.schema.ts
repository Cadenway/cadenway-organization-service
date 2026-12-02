import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import type { Role } from '../../../../../domain/value-objects/members/role.value-object.js';
import { organizations } from '../organizations/organization.schema.js';

/**
 * Table `members`: the memberships of the organizations. `user_id` names an account of
 * identity-service, never a foreign key into another service. A removed membership is kept with
 * `removed_at` and its last version; at most one active membership per account and organization,
 * and one active owner per organization, both by partial unique indexes. `organization_id` comes
 * first in every index a tenant query uses. The system queries filtered on an account (bounded
 * exceptions of `MODULE.md`) use `members_user_organization_active_index` (`user_id`,
 * `organization_id`, `id`) of the active rows, which also serves their order by organization and
 * lets the memberships of an account be read from the index alone. `0015` declares it in place of
 * `members_user_active_index` (`user_id`); `src/migrate.ts` builds it concurrently, then drops the
 * older one concurrently. Row-level security on `organization_id`, forced by the migration.
 *
 * `last_active_at` and `activity_version` (`0023`) hold the last activity of an active membership
 * from `user.activity-recorded.v1`: the start of its latest five-minute window and the version of
 * the activity record of identity-service, both `null` until a first window and again once the
 * membership is removed. Neither is part of the membership's `version` nor of `updated_at`.
 */
export const members = pgTable(
  'members',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id').notNull(),
    role: text('role').$type<Role>().notNull(),
    invitationId: uuid('invitation_id'),
    joinedAt: timestamp('joined_at', { withTimezone: true }).notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }),
    activityVersion: integer('activity_version'),
  },
  (table) => [
    uniqueIndex('members_organization_user_active_unique')
      .on(table.organizationId, table.userId)
      .where(sql`${table.removedAt} is null`),
    uniqueIndex('members_organization_owner_unique')
      .on(table.organizationId)
      .where(sql`${table.role} = 'owner' and ${table.removedAt} is null`),
    index('members_user_organization_active_index')
      .on(table.userId, table.organizationId, table.id)
      .where(sql`${table.removedAt} is null`),
    index('members_organization_membership_index').on(table.organizationId, table.id),
    check('members_role_check', sql`${table.role} in ('owner', 'admin', 'member', 'guest')`),
    check('members_version_check', sql`${table.version} >= 1`),
    check(
      'members_activity_check',
      sql`(${table.lastActiveAt} is null and ${table.activityVersion} is null) or (${table.lastActiveAt} is not null and ${table.activityVersion} >= 1)`,
    ),
    organizationPolicy('members_organization_isolation'),
  ],
);
