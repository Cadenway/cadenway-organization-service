import type {
  DeletedOrganization,
  OwnedOrganizationDeletion,
} from '@cadenway/contracts/types/internal/organization-service';

import type { DeletedOrganizationView } from '../../../../application/projections/organization-deletions/deleted-organization-view.projection.js';
import type { OwnedOrganizationDeletionView } from '../../../../application/projections/organization-deletions/owned-organization-deletion-view.projection.js';

/**
 * Function toOwnedOrganizationDeletionResponse
 *
 * @description
 * The `OwnedOrganizationDeletion` of the contract, dates in ISO 8601.
 *
 * @param {OwnedOrganizationDeletionView} view - The pending deletion.
 * @returns {OwnedOrganizationDeletion} The item.
 */
export function toOwnedOrganizationDeletionResponse(
  view: OwnedOrganizationDeletionView,
): OwnedOrganizationDeletion {
  return {
    id: view.id,
    organizationId: view.organizationId,
    name: view.name,
    slug: view.slug,
    deleteAt: view.deleteAt.toISOString(),
  };
}

/**
 * Function toDeletedOrganizationResponse
 *
 * @description
 * The `DeletedOrganization` of the contract, the tombstone and nothing else.
 *
 * @param {DeletedOrganizationView} view - The tombstone.
 * @returns {DeletedOrganization} The item.
 */
export function toDeletedOrganizationResponse(view: DeletedOrganizationView): DeletedOrganization {
  return {
    organizationId: view.organizationId,
    deletedAt: view.deletedAt.toISOString(),
    ownerUserId: view.ownerUserId,
    organization: { name: view.name },
  };
}
