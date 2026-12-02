import type { DeletedOrganizationPage } from '../../../../models/organization-deletions/deleted-organization-page.model.js';
import type { DeletedOrganizationPosition } from '../../../../models/organization-deletions/deleted-organization-position.model.js';
import type { DeletedOrganizationView } from '../../../../projections/organization-deletions/deleted-organization-view.projection.js';

/**
 * Interface DeletedOrganizationRepository
 *
 * @description
 * The tombstones of the organizations deleted for good and the durable work that erases their
 * rows, bound to a system transaction: neither belongs to an organization any more.
 */
export interface DeletedOrganizationRepository {
  // #region Methods
  /**
   * Method record
   *
   * @description
   * Writes the tombstone of an organization and its erasure work, in the transaction of its final
   * deletion. Neither is ever written twice for one organization.
   *
   * @param {DeletedOrganizationView} tombstone - The tombstone.
   * @param {string} deletionId - The deletion carried out.
   * @returns {Promise<void>} Resolves once written.
   */
  record(tombstone: DeletedOrganizationView, deletionId: string): Promise<void>;

  /**
   * Method wasDeleted
   *
   * @description
   * Whether the organization has a tombstone: deleted for good, its rows erased or being erased.
   * Readable from a tenant transaction, so an event handler drops a late event of it.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} `true` once deleted for good.
   */
  wasDeleted(organizationId: string): Promise<boolean>;

  /**
   * Method list
   *
   * @description
   * One page of tombstones in the order of their deletion, strictly after a position.
   *
   * @param {DeletedOrganizationPosition | null} after - The last returned tombstone, or `null`.
   * @param {number} limit - Page size.
   * @returns {Promise<DeletedOrganizationPage>} The page.
   */
  list(after: DeletedOrganizationPosition | null, limit: number): Promise<DeletedOrganizationPage>;

  /**
   * Method claimErasure
   *
   * @description
   * Takes the lease of the oldest unfinished erasure whose lease is free or lapsed, skipping one
   * another run holds, for `leaseSeconds` on the database clock.
   *
   * @param {number} leaseSeconds - How long the lease lasts.
   * @returns {Promise<string | null>} The organization to erase, or `null` when none waits.
   */
  claimErasure(leaseSeconds: number): Promise<string | null>;

  /**
   * Method eraseBatch
   *
   * @description
   * Deletes at most `limit` rows of the organization from the first of its tables, in the order
   * of their foreign keys, that still holds some, the organization itself last. Idempotent: a
   * batch run again deletes what is left.
   *
   * @param {string} organizationId - The organization deleted for good.
   * @param {number} limit - The most rows to delete.
   * @returns {Promise<number>} How many rows it deleted; `0` once nothing is left.
   */
  eraseBatch(organizationId: string, limit: number): Promise<number>;

  /**
   * Method completeErasure
   *
   * @description
   * Marks the erasure of an organization done; its tombstone stays.
   *
   * @param {string} organizationId - The erased organization.
   * @returns {Promise<void>} Resolves once written.
   */
  completeErasure(organizationId: string): Promise<void>;
  // #endregion
}
