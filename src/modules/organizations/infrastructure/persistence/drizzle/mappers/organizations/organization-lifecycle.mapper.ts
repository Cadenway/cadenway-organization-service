import { sql } from 'drizzle-orm';
import type { AnyColumn, SQL } from 'drizzle-orm';

/**
 * Function activeOrganization
 *
 * @description
 * The condition that the organization of a row is `active`, neither its deletion scheduled nor
 * done: the access cut of the deletion for the reads that do not go through the tenant
 * transaction of a request (the membership proof, the member names, the automation recipients,
 * the logo). A primary-key lookup per row.
 *
 * @param {AnyColumn} organizationId - The column of the organization of the row.
 * @returns {SQL} The condition.
 */
export function activeOrganization(organizationId: AnyColumn): SQL {
  return sql`exists (select 1 from organizations as active_organization where active_organization.id = ${organizationId} and active_organization.lifecycle = 'active')`;
}

/**
 * Function lifecycleLockKey
 *
 * @description
 * The key of the transaction advisory lock of the lifecycle of an organization: every write of a
 * request on the organization holds it shared for its whole transaction, every deletion transition
 * (scheduling, cancellation, final deletion) holds it exclusive. A transition waits for the writes
 * in flight and the writes that come after it wait for it, then read the lifecycle it committed.
 *
 * @param {string} organizationId - The organization.
 * @returns {SQL} The 64-bit key.
 */
export function lifecycleLockKey(organizationId: string): SQL {
  return sql`hashtextextended(${`organization-lifecycle:${organizationId.toLowerCase()}`}, 0)`;
}

/**
 * Function notDeletedOrganization
 *
 * @description
 * The condition that the organization of a row is not deleted for good: the exports for
 * projection rebuilds and the ownerships keep an organization whose deletion is only scheduled.
 *
 * @param {AnyColumn} organizationId - The column of the organization of the row.
 * @returns {SQL} The condition.
 */
export function notDeletedOrganization(organizationId: AnyColumn): SQL {
  return sql`exists (select 1 from organizations as kept_organization where kept_organization.id = ${organizationId} and kept_organization.lifecycle <> 'deleted')`;
}
