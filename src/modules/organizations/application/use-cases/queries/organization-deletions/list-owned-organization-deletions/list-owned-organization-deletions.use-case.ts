import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { Page } from '../../../../models/pagination/page.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { OwnedOrganizationDeletionView } from '../../../../projections/organization-deletions/owned-organization-deletion-view.projection.js';
import type { ListOwnedOrganizationDeletionsInput } from './list-owned-organization-deletions.input.js';

/**
 * Class ListOwnedOrganizationDeletions
 *
 * @description
 * Lists the pending deletions, `deleteAt` not reached, of the organizations the actor owns
 * (`GET /internal/v1/users/{userId}/organization-deletions`), sorted by `deleteAt` then id: the
 * organizations the owner can still restore. A read-only system transaction filtered on the actor
 * (a bounded exception of decision 9). A `userId` other than the actor answers
 * `404 user.not-found`.
 */
export class ListOwnedOrganizationDeletions {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transactions of the module and the clock.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The instant the deletions are still pending at.
   * @constructor
   */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Reads one page.
   *
   * @param {ListOwnedOrganizationDeletionsInput} input - The actor, the path and the page.
   * @returns {Promise<Page<OwnedOrganizationDeletionView>>} The page.
   * @throws {OrganizationRefusal} `user-not-found`.
   */
  public execute(
    input: ListOwnedOrganizationDeletionsInput,
  ): Promise<Page<OwnedOrganizationDeletionView>> {
    if (input.userId.toLowerCase() !== input.actorUserId.toLowerCase()) {
      return Promise.reject(new OrganizationRefusal({ reason: 'user-not-found' }));
    }
    const now: Date = this.clock.now();
    return this.unitOfWork.runAcrossOrganizations(
      (store: OrganizationsStore): Promise<Page<OwnedOrganizationDeletionView>> =>
        store.organizationDeletions.listOwned(input.actorUserId, now, input.after, input.limit),
      { readOnly: true },
    );
  }
  // #endregion
}
