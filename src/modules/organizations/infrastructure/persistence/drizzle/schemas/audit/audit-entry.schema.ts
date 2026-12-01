import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { organizations } from '../organizations/organization.schema.js';

/**
 * The audit log of each organization ("Journal d'audit", `components/audit-log.yaml`). A row is
 * written once, in the transaction of the action it records, and never changed, except for the
 * names `user.deleted.v1` clears (`actor_name`, `target_label` of a member target and
 * `details.previousOwnerName`); so it has no `version` nor `updated_at`. The scheduled purge
 * deletes the rows older than the retention of the organization's plan.
 *
 * - `target_user_id` is the account of a member target, kept to find the entries of a deleted
 *   account; the contract never answers it.
 * - `source_event_id` is the id of the event of another service a row records, unique in its
 *   organization, so a redelivery records nothing more. An event that records several facts
 *   (`subscription.changed.v2`) keys each entry by a UUID derived from the event id and the fact.
 * - `subscription_entitlement_version` is the entitlement version of the `subscription.changed.v1`
 *   event a `subscription.changed` entry came from, never answered: the recording of
 *   `subscription.changed.v2` skips a plan change v1 already recorded at that version.
 * - Account ids are lower-cased (`actor_id` of a user, `details.previousOwnerUserId`), checked,
 *   so the forgetting of an account compares one spelling.
 * - `occurred_at` of an action of this service is `clock_timestamp()` at the insert, after the
 *   locks of the change, not the start of its transaction.
 * - The actions, categories and types are checked against the values of the contract, the
 *   invitation link and the transfer of ownership included, so the phases that record them need
 *   no migration; a later value is an ordinary expand migration.
 */
export const auditEntries = pgTable(
  'audit_entries',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`uuidv7()`),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
    category: text('category').notNull(),
    action: text('action').notNull(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id').notNull(),
    actorName: text('actor_name'),
    targetType: text('target_type'),
    targetId: text('target_id'),
    targetLabel: text('target_label'),
    targetUserId: uuid('target_user_id'),
    ipAddress: text('ip_address'),
    details: jsonb('details')
      .notNull()
      .default(sql`'{}'::jsonb`),
    sourceEventId: uuid('source_event_id'),
    subscriptionEntitlementVersion: bigint('subscription_entitlement_version', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // Newest-first pages of an organization, with the period filter, and the purge of an
    // organization by its retention (oldest first, read backward).
    index('audit_entries_organization_occurred_index').on(
      table.organizationId,
      table.occurredAt,
      table.id,
    ),
    // The category filter of an organization.
    index('audit_entries_organization_category_index').on(
      table.organizationId,
      table.category,
      table.occurredAt,
      table.id,
    ),
    // The actor filter of an organization.
    index('audit_entries_organization_actor_index').on(
      table.organizationId,
      table.actorId,
      table.occurredAt,
      table.id,
    ),
    uniqueIndex('audit_entries_organization_source_event_unique')
      .on(table.organizationId, table.sourceEventId)
      .where(sql`${table.sourceEventId} is not null`),
    // The forgetting of a deleted account, across organizations (system transaction): only the
    // entries that still carry a name, so an entry leaves the index once forgotten and the
    // reconciliation of the purge job probes nothing for an account already forgotten.
    index('audit_entries_actor_user_index')
      .on(table.actorId)
      .where(sql`${table.actorType} = 'user' and ${table.actorName} is not null`),
    index('audit_entries_target_user_index')
      .on(table.targetUserId)
      .where(sql`${table.targetLabel} is not null`),
    index('audit_entries_previous_owner_index')
      .on(sql`(${table.details} ->> 'previousOwnerUserId')`)
      .where(sql`(${table.details} ->> 'previousOwnerName') is not null`),
    check(
      'audit_entries_category_check',
      sql`${table.category} in ('organization', 'members', 'invitations', 'billing')`,
    ),
    check(
      'audit_entries_action_check',
      sql`${table.action} in ('organization.created', 'organization.updated', 'organization.logo-changed', 'ownership-transfer.requested', 'ownership-transfer.cancelled', 'organization.ownership-transferred', 'member.joined', 'member.role-changed', 'member.removed', 'invitation.issued', 'invitation.revoked', 'invitation-link.created', 'invitation-link.regenerated', 'invitation-link.disabled', 'subscription.changed', 'quota.threshold-reached', 'subscription.seats-changed', 'subscription.seat-change-scheduled', 'subscription.seat-change-cancelled', 'subscription.plan-change-scheduled', 'subscription.plan-change-cancelled')`,
    ),
    check(
      'audit_entries_actor_check',
      sql`${table.actorType} in ('user', 'automation', 'git', 'system') and char_length(${table.actorId}) between 1 and 100 and (${table.actorName} is null or char_length(${table.actorName}) <= 120)`,
    ),
    check(
      'audit_entries_target_check',
      sql`(${table.targetType} is null and ${table.targetId} is null and ${table.targetLabel} is null and ${table.targetUserId} is null) or (${table.targetType} in ('organization', 'member', 'invitation', 'invitation-link', 'quota') and (${table.targetId} is null or char_length(${table.targetId}) <= 100) and (${table.targetLabel} is null or char_length(${table.targetLabel}) <= 254))`,
    ),
    check(
      'audit_entries_ip_address_check',
      sql`${table.ipAddress} is null or char_length(${table.ipAddress}) between 1 and 45`,
    ),
    check('audit_entries_details_check', sql`jsonb_typeof(${table.details}) = 'object'`),
    check(
      'audit_entries_account_ids_check',
      sql`(${table.actorType} <> 'user' or ${table.actorId} ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') and (not ${table.details} ? 'previousOwnerUserId' or ${table.details} ->> 'previousOwnerUserId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')`,
    ),
    organizationPolicy('audit_entries_organization_isolation'),
  ],
);
