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

import type { OwnershipTransferCancellation } from '../../../../../domain/value-objects/ownership-transfers/ownership-transfer-cancellation.value-object.js';
import type { OwnershipTransferStatus } from '../../../../../domain/value-objects/ownership-transfers/ownership-transfer-status.value-object.js';
import { members } from '../members/member.schema.js';
import { organizations } from '../organizations/organization.schema.js';

/**
 * Constant ownershipTransfers
 *
 * @description
 * Table `ownership_transfers`: the transfers of ownership of the organizations, kept after their
 * end. At most one `pending` per organization (partial unique index); an expired one stays
 * `pending` until a newer request stores it as `expired`, since the status is read from
 * `expires_at`. The received list reads the pending transfers of an account across organizations
 * by `ownership_transfers_recipient_pending_index`; the latest transfer of an organization is read
 * by `ownership_transfers_organization_index`. `from_member_version` and `to_member_version` are
 * the versions of the two memberships the transfer was made against: a change of either that this
 * release did not follow (a release without transfers changing or removing the recipient) makes it
 * unacceptable.
 */
export const ownershipTransfers = pgTable(
  'ownership_transfers',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    fromMemberId: uuid('from_member_id')
      .notNull()
      .references(() => members.id),
    fromUserId: uuid('from_user_id').notNull(),
    fromMemberVersion: integer('from_member_version').notNull(),
    toMemberId: uuid('to_member_id')
      .notNull()
      .references(() => members.id),
    toUserId: uuid('to_user_id').notNull(),
    toMemberVersion: integer('to_member_version').notNull(),
    status: text('status').$type<OwnershipTransferStatus>().notNull(),
    reason: text('reason').$type<OwnershipTransferCancellation>(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('ownership_transfers_organization_pending_unique')
      .on(table.organizationId)
      .where(sql`${table.status} = 'pending'`),
    index('ownership_transfers_organization_index').on(table.organizationId, table.id),
    index('ownership_transfers_recipient_pending_index')
      .on(table.toUserId, table.requestedAt, table.id)
      .where(sql`${table.status} = 'pending'`),
    check(
      'ownership_transfers_status_check',
      sql`${table.status} in ('pending', 'expired', 'accepted', 'declined', 'cancelled')`,
    ),
    check(
      'ownership_transfers_reason_check',
      sql`(${table.status} = 'cancelled') = (${table.reason} is not null)`,
    ),
    check(
      'ownership_transfers_answered_check',
      sql`(${table.status} in ('accepted', 'declined', 'cancelled')) = (${table.answeredAt} is not null)`,
    ),
    check(
      'ownership_transfers_parties_check',
      sql`${table.fromMemberId} <> ${table.toMemberId} and ${table.fromUserId} <> ${table.toUserId}`,
    ),
    check('ownership_transfers_version_check', sql`${table.version} in (1, 2)`),
    organizationPolicy('ownership_transfers_organization_isolation'),
  ],
);
