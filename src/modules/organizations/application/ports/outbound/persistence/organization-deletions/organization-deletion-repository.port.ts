import type { OrganizationDeletionStatesModel } from '../../../../models/organization-deletions/organization-deletion-states.model.js';

import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OrganizationDeletionDraft } from '../../../../../domain/value-objects/organization-deletions/organization-deletion-draft.value-object.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { PagePosition } from '../../../../models/pagination/page-position.model.js';
import type { PendingOrganizationDeletionView } from '../../../../projections/organization-deletions/pending-organization-deletion-view.projection.js';
import type { OwnedOrganizationDeletionView } from '../../../../projections/organization-deletions/owned-organization-deletion-view.projection.js';

/**
 * Interface OrganizationDeletionRepository
 *
 * @description
 * The scheduled deletions of the organizations, bound to the transaction of a unit of work. In a
 * tenant transaction it reaches the deletions of that organization only; `locate`, `listOwned`
 * and `claimDue` read across organizations, in a system transaction only.
 */
export interface OrganizationDeletionRepository {
  // #region Methods
  /**
   * Method lockTransitions
   *
   * @description
   * Takes the lifecycle lock of an organization exclusive until the commit, the first lock of the
   * scheduling and of the cancellation: it waits for the writes in flight, which hold it shared,
   * and the writes that start after it wait for the commit, then read the new lifecycle.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<void>} Resolves once the lock is held.
   */
  lockTransitions(organizationId: string): Promise<void>;

  /**
   * Method tryLockTransitions
   *
   * @description
   * Tries the exclusive lifecycle lock once, without waiting, for the final deletion, which holds
   * the row of the organization already.
   *
   * @param {string} organizationId - The organization.
   * @returns {Promise<boolean>} Whether the lock is held.
   */
  tryLockTransitions(organizationId: string): Promise<boolean>;

  /**
   * Method insert
   *
   * @description
   * Stores a new pending deletion; PostgreSQL assigns its id.
   *
   * @param {OrganizationDeletionDraft} draft - The deletion to store.
   * @returns {Promise<OrganizationDeletion>} The stored deletion.
   */
  insert(draft: OrganizationDeletionDraft): Promise<OrganizationDeletion>;

  /**
   * Method findPending
   *
   * @description
   * Loads the pending deletion of an organization, optionally locked until the commit.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {boolean} lock - Whether to lock it `FOR UPDATE`.
   * @returns {Promise<OrganizationDeletion | null>} The deletion, or `null`.
   */
  findPending(organizationId: string, lock: boolean): Promise<OrganizationDeletion | null>;

  /**
   * Method findForUpdate
   *
   * @description
   * Loads a deletion of an organization by id and locks it until the commit: the row a
   * cancellation and the final deletion serialize on.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {string} deletionId - Id of the deletion.
   * @returns {Promise<OrganizationDeletion | null>} The deletion, or `null`.
   */
  findForUpdate(organizationId: string, deletionId: string): Promise<OrganizationDeletion | null>;

  /**
   * Method locate
   *
   * @description
   * Finds a deletion by id across organizations, without a lock, so a cancellation can open the
   * tenant transaction of its organization. System transactions only.
   *
   * @param {string} deletionId - Id of the deletion.
   * @returns {Promise<OrganizationDeletion | null>} The deletion, or `null`.
   */
  locate(deletionId: string): Promise<OrganizationDeletion | null>;

  /**
   * Method update
   *
   * @description
   * Writes the end of a locked pending deletion.
   *
   * @param {OrganizationDeletion} deletion - The deletion after its cancellation or completion.
   * @returns {Promise<void>} Resolves once written.
   * @throws {Error} When the stored deletion is not pending any more.
   */
  update(deletion: OrganizationDeletion): Promise<void>;

  /**
   * Method listOwned
   *
   * @description
   * One page of the pending deletions, `deleteAt` after `now`, of the organizations an account
   * owns, sorted by `deleteAt` then id. System transactions only, filtered on the account.
   *
   * @param {string} ownerUserId - The account.
   * @param {Date} now - The instant the deletions are still pending at.
   * @param {PagePosition | null} after - Where the previous page ended (`deleteAt` in ISO 8601).
   * @param {number} limit - Page size.
   * @returns {Promise<Page<OwnedOrganizationDeletionView>>} The page.
   */
  listOwned(
    ownerUserId: string,
    now: Date,
    after: PagePosition | null,
    limit: number,
  ): Promise<Page<OwnedOrganizationDeletionView>>;

  /**
   * Lists pending deletions in organization id order in a read-only system transaction.
   *
   * @param {string | null} after - The last organization id, or null for the first page.
   * @param {number} limit - Maximum number of items.
   * @returns {Promise<Page<PendingOrganizationDeletionView>>} The page.
   */
  listPending(after: string | null, limit: number): Promise<Page<PendingOrganizationDeletionView>>;

  /**
   * Reads live states and then tombstones for missing ids, in a repeatable-read system transaction.
   *
   * @param {readonly string[]} organizationIds - At most 100 distinct normalized ids.
   * @returns {Promise<OrganizationDeletionStatesModel>} The states and unknown ids.
   */
  lookupStates(organizationIds: readonly string[]): Promise<OrganizationDeletionStatesModel>;

  /**
   * Method claimDue
   *
   * @description
   * Finds the earliest pending deletion whose `deleteAt` has passed and locks its organization,
   * skipping one another transaction holds (a cancellation, another claim). System transactions
   * only; the caller then locks the deletion and checks it again.
   *
   * @param {Date} now - The instant.
   * @returns {Promise<OrganizationDeletion | null>} The claimed deletion, or `null` when none is due.
   */
  claimDue(now: Date): Promise<OrganizationDeletion | null>;
  // #endregion
}
