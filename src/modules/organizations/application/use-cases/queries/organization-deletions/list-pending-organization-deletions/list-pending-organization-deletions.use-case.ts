import type { Page } from '../../../../models/pagination/page.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { PendingDeletionCursor } from '../../../../ports/outbound/pagination/organization-deletions/pending-deletion-cursor.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { PendingOrganizationDeletionView } from '../../../../projections/organization-deletions/pending-organization-deletion-view.projection.js';

/** Lists pending deletions in a read-only system transaction, one snapshot per page. */
export class ListPendingOrganizationDeletions {
  // #region Constructor
  /** Binds the system transactions and the operation-bound cursor. */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly cursor: PendingDeletionCursor,
  ) {}
  // #endregion

  // #region Methods
  /** Reads a page with a size from 1 to 100. */
  public async execute(input: { readonly cursor?: string; readonly limit: number }): Promise<{
    readonly items: readonly PendingOrganizationDeletionView[];
    readonly nextCursor: string | null;
  }> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) {
      throw new RangeError('The page limit must be an integer from 1 to 100.');
    }
    const after: string | null = this.cursor.read(input.cursor);
    const page: Page<PendingOrganizationDeletionView> =
      await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<Page<PendingOrganizationDeletionView>> =>
          store.organizationDeletions.listPending(after, input.limit),
        { readOnly: true },
      );
    return { items: page.items, nextCursor: this.cursor.write(page.next?.id ?? null) };
  }
  // #endregion
}
