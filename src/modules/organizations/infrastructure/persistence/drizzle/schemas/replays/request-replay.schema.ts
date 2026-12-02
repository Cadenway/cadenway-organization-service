import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, index, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import type { ReplayOperation } from '../../../../../application/models/replays/replay-operation.model.js';
import { organizations } from '../organizations/organization.schema.js';

/**
 * Constant requestReplays
 *
 * @description
 * Table `request_replays`: one record per verified organization, acting user, operation and
 * `Idempotency-Key` (its SHA-256 digest, never the key) of the keyed writes whose retry must not
 * run again: the creation and the regeneration of the invitation link and the request of a transfer
 * of ownership. It keeps the fingerprint of the request (`request_digest`), the id of the link or
 * of the transfer the answer named (`resource_id`) and the answer itself (`response`), sealed for
 * the invitation link since it holds the token. Written once, in the transaction of the write,
 * and live for 24 hours on the database clock (`expires_at`).
 */
export const requestReplays = pgTable(
  'request_replays',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    actorUserId: uuid('actor_user_id').notNull(),
    operation: text('operation').$type<ReplayOperation>().notNull(),
    keyDigest: text('key_digest').notNull(),
    requestDigest: text('request_digest').notNull(),
    resourceId: uuid('resource_id').notNull(),
    response: text('response').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'request_replays_pkey',
      columns: [table.organizationId, table.actorUserId, table.operation, table.keyDigest],
    }),
    index('request_replays_expiry_index').on(table.expiresAt),
    index('request_replays_organization_recent_index').on(
      table.organizationId,
      table.operation,
      table.createdAt,
    ),
    check(
      'request_replays_operation_check',
      sql`${table.operation} in ('invitation-link.create', 'invitation-link.regenerate', 'ownership-transfer.request', 'organization-deletion.schedule')`,
    ),
    check('request_replays_key_digest_check', sql`${table.keyDigest} ~ '^[0-9a-f]{64}$'`),
    check('request_replays_request_digest_check', sql`${table.requestDigest} ~ '^[0-9a-f]{64}$'`),
    organizationPolicy('request_replays_organization_isolation'),
  ],
);
