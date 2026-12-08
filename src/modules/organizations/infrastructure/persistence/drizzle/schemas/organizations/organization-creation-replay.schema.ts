import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import {
  check,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Constant systemAccess
 *
 * @description
 * The condition of the policy of `organization_creation_replays`: a system transaction of the kit.
 *
 * @type {SQL}
 */
const systemAccess: SQL = sql`current_setting('app.system_access', true) = 'on'`;

/**
 * Table `organization_creation_replays`: one row per acting user and `Idempotency-Key` of a keyed
 * creation of an organization (`POST /internal/v1/organization-creations`), the key kept as its
 * SHA-256 digest only. The table belongs to no organization, like the user directory: the key is
 * scoped to the user and the organization does not exist before its creation, so it carries no
 * `organization_id`. Its forced row-level security policy admits the system transactions only
 * (`app.system_access`), the only ones the keyed creation and its purge run in, each statement
 * naming its user: a tenant transaction reads, writes and deletes none of its rows, which list
 * invited addresses. A row is first a `reserved` key, taken in a short transaction of its own before the
 * creation runs, with a `lease_id` and a 30-second lease in `expires_at`; the creation's own
 * transaction turns it into a `committed` record of its first final answer (`answer`, a `201` or a
 * final refusal), replayed until `expires_at`, 24 hours after the end of the lease, which the commit
 * precedes; a failed creation deletes it. `request_digest` is the SHA-256 fingerprint of the
 * canonical request, never the request. The admission of a fresh key counts the user's
 * reservations (`organization_creation_replays_reservation_index`) and newest records
 * (`organization_creation_replays_actor_expiry_index`); the
 * `organization.purge-organization-creation-replays` job deletes the rows whose time ran out
 * (`organization_creation_replays_expiry_index`). The deferred trigger
 * `organization_creation_replays_record_within_lease` of `0024` refuses a COMMIT that records an
 * answer after its lease.
 */
export const organizationCreationReplays = pgTable(
  'organization_creation_replays',
  {
    actorUserId: uuid('actor_user_id').notNull(),
    keyDigest: text('key_digest').notNull(),
    requestDigest: text('request_digest').notNull(),
    state: text('state').$type<'reserved' | 'committed'>().notNull(),
    leaseId: uuid('lease_id'),
    answer: jsonb('answer').$type<Readonly<Record<string, unknown>>>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'organization_creation_replays_pkey',
      columns: [table.actorUserId, table.keyDigest],
    }),
    index('organization_creation_replays_actor_expiry_index').on(
      table.actorUserId,
      table.expiresAt,
    ),
    index('organization_creation_replays_expiry_index').on(table.expiresAt),
    // The reservations of a user only, which the replay record budget counts and reclaims under its
    // admission lock without scanning its records.
    index('organization_creation_replays_reservation_index')
      .on(table.actorUserId, table.expiresAt)
      .where(sql`${table.state} = 'reserved'`),
    check(
      'organization_creation_replays_key_digest_check',
      sql`${table.keyDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'organization_creation_replays_request_digest_check',
      sql`${table.requestDigest} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      'organization_creation_replays_state_check',
      sql`(${table.state} = 'reserved' and ${table.leaseId} is not null and ${table.answer} is null) or (${table.state} = 'committed' and ${table.leaseId} is null and ${table.answer} is not null)`,
    ),
    pgPolicy('organization_creation_replays_system_isolation', {
      for: 'all',
      using: systemAccess,
      withCheck: systemAccess,
    }),
  ],
);
