import type { Organization } from '../../../domain/aggregates/organization/organization.aggregate.js';
import type { OrganizationsStore } from '../../models/transactions/organizations-store.model.js';

/**
 * Function isDeletedForGood
 *
 * @description
 * Whether an organization was deleted for good: its row is still there as `deleted` while the
 * erasure runs, or gone with its tombstone kept. An event handler drops a late event of it, so the
 * delivery is acknowledged rather than retried against erased rows.
 *
 * @param {OrganizationsStore} store - The store of the transaction.
 * @param {string} organizationId - The organization.
 * @returns {Promise<boolean>} `true` once deleted for good.
 */
export async function isDeletedForGood(
  store: OrganizationsStore,
  organizationId: string,
): Promise<boolean> {
  const organization: Organization | null = await store.organizations.find(organizationId);
  return organization === null
    ? store.deletedOrganizations.wasDeleted(organizationId)
    : organization.snapshot.lifecycle === 'deleted';
}
