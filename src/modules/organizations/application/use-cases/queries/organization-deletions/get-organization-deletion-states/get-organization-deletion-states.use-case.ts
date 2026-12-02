import type { OrganizationDeletionStatesModel } from '../../../../models/organization-deletions/organization-deletion-states.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/** Reads deletion states across organizations in one repeatable-read system snapshot. */
export class GetOrganizationDeletionStates {
  // #region Constructor
  /** Binds the system unit of work. */
  public constructor(private readonly unitOfWork: OrganizationsUnitOfWork) {}
  // #endregion

  // #region Methods
  /** Deduplicates the requested ids and reads their states in one snapshot. */
  public execute(input: {
    readonly organizationIds: readonly string[];
  }): Promise<OrganizationDeletionStatesModel> {
    if (input.organizationIds.length < 1 || input.organizationIds.length > 100) {
      throw new RangeError('The lookup requires between 1 and 100 organization ids.');
    }
    const ids: string[] = [
      ...new Set(input.organizationIds.map((id: string): string => id.toLowerCase())),
    ];
    return this.unitOfWork.runAcrossOrganizations(
      (store: OrganizationsStore): Promise<OrganizationDeletionStatesModel> =>
        store.organizationDeletions.lookupStates(ids),
      { readOnly: true, isolationLevel: 'repeatable read' },
    );
  }
  // #endregion
}
