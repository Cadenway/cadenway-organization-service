import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { RecordMemberActivityInput } from './record-member-activity.input.js';

/**
 * Class RecordMemberActivity
 *
 * @description
 * Applies `user.activity-recorded.v1` to the last activity of a membership ("Last activity" of
 * `openapi/internal/organization-service.yaml`): in the tenant transaction of the event's
 * organization, which the deduplicator of the consumer opened and this joins, on the membership
 * only while it is active and belongs to the account of the event, keeping the greatest window and
 * the greatest version (`MemberRepository.recordActivity`). A redelivery, a late event, a removed
 * membership or an organization this service no longer holds changes nothing. It writes no audit
 * entry, appends no event and moves neither the version of the membership nor its `ETag`.
 *
 * It reaches an organization whose deletion is scheduled too (`reachInactive`), as every event
 * handler does: its memberships stay active until the final deletion erases them.
 */
export class RecordMemberActivity {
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
   * Records the window.
   *
   * @param {RecordMemberActivityInput} input - The organization and the window.
   * @returns {Promise<boolean>} `true` when the last activity advanced, `false` when the event
   * changed nothing.
   */
  public execute(input: RecordMemberActivityInput): Promise<boolean> {
    return this.unitOfWork.runInRequestOrganization(
      (store: OrganizationsStore): Promise<boolean> =>
        store.members.recordActivity(input.organizationId, input.activity),
      { reachInactive: true },
    );
  }
  // #endregion
}
