import type { DeletedOrganizationPage } from '../../../../models/organization-deletions/deleted-organization-page.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { ListDeletedOrganizationsInput } from './list-deleted-organizations.input.js';

/**
 * Class ListDeletedOrganizations
 *
 * @description
 * Lists the tombstones of the organizations deleted for good (`GET /internal/v1/deleted-organizations`)
 * in the order of their deletion, strictly after the last returned one, for the services that
 * erase tenant data and recover a missed `organization.deleted.v1` or rebuild a projection. A
 * read-only system transaction on the tombstones, which belong to no organization any more. A
 * tombstone is written with its event, so every committed deletion is here; an organization whose
 * deletion is only scheduled is not.
 */
export class ListDeletedOrganizations {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the transactions of the module.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @constructor
   */
  public constructor(private readonly unitOfWork: OrganizationsUnitOfWork) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Reads one page.
   *
   * @param {ListDeletedOrganizationsInput} input - Where the page starts and its size.
   * @returns {Promise<DeletedOrganizationPage>} The page.
   */
  public execute(input: ListDeletedOrganizationsInput): Promise<DeletedOrganizationPage> {
    return this.unitOfWork.runAcrossOrganizations(
      (store: OrganizationsStore): Promise<DeletedOrganizationPage> =>
        store.deletedOrganizations.list(input.after, input.limit),
      { readOnly: true },
    );
  }
  // #endregion
}
