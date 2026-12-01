import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';

/**
 * The cutover point of the subscription entries of an organization
 * (`asyncapi/billing-service.yaml`, `subscriptionChangedV2`): the entitlement version of the first
 * `subscription.changed.v2` event its audit log handled. Written once, by the first such event,
 * and never changed; without a row, the organization still records its plan changes from
 * `subscription.changed.v1` only. Both recordings read it under the transaction advisory lock of
 * the organization's subscription entries.
 *
 * No foreign key to `organizations`: adding one would lock that table in the migration, which then
 * could deadlock with the creation of an organization (it writes `organizations`, then
 * `audit_entries`). The deletion of an organization, a later phase, deletes its row as it deletes
 * its audit entries.
 */
export const subscriptionAuditCutovers = pgTable(
  'subscription_audit_cutovers',
  {
    organizationId: uuid('organization_id').primaryKey(),
    entitlementVersion: bigint('entitlement_version', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      'subscription_audit_cutovers_version_check',
      sql`${table.entitlementVersion} between 0 and 9007199254740991`,
    ),
    organizationPolicy('subscription_audit_cutovers_organization_isolation'),
  ],
);
