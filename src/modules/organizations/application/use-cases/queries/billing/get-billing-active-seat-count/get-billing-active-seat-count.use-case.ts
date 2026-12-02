import { OrganizationInactiveError } from '../../../../../domain/errors/organization-deletions/organization-inactive.error.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';

/** Reads the current billable seats of the organization selected by the caller. */
export class GetBillingActiveSeatCount {
  // #region Constructor
  /** Binds the query to the verified tenant transaction. */
  public constructor(private readonly work: OrganizationsUnitOfWork) {}
  // #endregion

  // #region Methods
  /**
   * Returns null only when the tenant is missing, or when its deletion is scheduled or done (the
   * access cut of the deletion).
   */
  public async execute(organizationId: string): Promise<number | null> {
    try {
      return await this.work.runInRequestOrganization(
        (store) => store.organizations.countActiveSeats(organizationId),
        { readOnly: true },
      );
    } catch (error) {
      if (error instanceof OrganizationInactiveError) return null;
      throw error;
    }
  }
  // #endregion
}
