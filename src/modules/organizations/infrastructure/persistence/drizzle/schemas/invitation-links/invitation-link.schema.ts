import { organizationPolicy } from '@cadenway/nest-common/database';
import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { organizations } from '../organizations/organization.schema.js';

/**
 * Constant invitationLinks
 *
 * @description
 * Table `invitation_links`: the invitation link slot of each organization, one row created on its
 * first use, which every write of the link and every acceptance lock `FOR UPDATE` first, and the
 * current link in it, or none (`link_id` null) when it is off. The token is kept sealed
 * (`sealed_token`, AES-256-GCM) so that the owner and the admins can copy it again, and found by
 * its keyed digest (`token_digest`, HMAC-SHA-256), unique across organizations; neither is ever
 * logged. `link_id` comes from `uuidv7()` at each creation and regeneration.
 */
export const invitationLinks = pgTable(
  'invitation_links',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id),
    linkId: uuid('link_id'),
    tokenDigest: text('token_digest'),
    sealedToken: text('sealed_token'),
    role: text('role').$type<'member'>(),
    validityDays: integer('validity_days').$type<1 | 7 | 30>(),
    allowedEmailDomain: text('allowed_email_domain'),
    createdByUserId: uuid('created_by_user_id'),
    linkCreatedAt: timestamp('link_created_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('invitation_links_link_id_unique').on(table.linkId),
    uniqueIndex('invitation_links_token_digest_unique').on(table.tokenDigest),
    check(
      'invitation_links_state_check',
      sql`(${table.linkId} is null and ${table.tokenDigest} is null and ${table.sealedToken} is null and ${table.role} is null and ${table.validityDays} is null and ${table.allowedEmailDomain} is null and ${table.createdByUserId} is null and ${table.linkCreatedAt} is null and ${table.expiresAt} is null) or (${table.linkId} is not null and ${table.tokenDigest} is not null and ${table.sealedToken} is not null and ${table.role} is not null and ${table.validityDays} is not null and ${table.createdByUserId} is not null and ${table.linkCreatedAt} is not null and ${table.expiresAt} is not null)`,
    ),
    check('invitation_links_role_check', sql`${table.role} in ('member')`),
    check('invitation_links_validity_days_check', sql`${table.validityDays} in (1, 7, 30)`),
    check('invitation_links_token_digest_check', sql`${table.tokenDigest} ~ '^[0-9a-f]{64}$'`),
    check(
      'invitation_links_allowed_email_domain_check',
      sql`${table.allowedEmailDomain} = lower(${table.allowedEmailDomain})`,
    ),
    check('invitation_links_version_check', sql`${table.version} >= 1`),
    organizationPolicy('invitation_links_organization_isolation'),
  ],
);
