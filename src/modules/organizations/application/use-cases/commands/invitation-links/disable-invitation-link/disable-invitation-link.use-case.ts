import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { StoredInvitationLink } from '../../../../models/invitation-links/stored-invitation-link.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import { requireLinkManager } from '../../../../services/invitation-links/invitation-link-view.service.js';
import type { DisableInvitationLinkInput } from './disable-invitation-link.input.js';

/**
 * Class DisableInvitationLink
 *
 * @description
 * Removes the invitation link of the organization of the token under the lock of its slot, so its
 * token stops working for every acceptance that commits after it
 * (`DELETE /internal/v1/organization/invitation-link`); disabling it again changes nothing. Owner
 * and admins only. Records `invitation-link.disabled` when there was a link; emits nothing. The
 * people who joined with it stay members.
 */
export class DisableInvitationLink {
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
   * Disables the link.
   *
   * @param {DisableInvitationLinkInput} input - The actor and the organization.
   * @returns {Promise<void>} Resolves once no link is left.
   * @throws {OrganizationRefusal} `organization-not-found` or `role-forbidden`.
   */
  public async execute(input: DisableInvitationLinkInput): Promise<void> {
    try {
      await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<void> => {
          await store.audit.holdNames([input.actorUserId]);
          await requireLinkManager(store, input.organizationId, input.actorUserId);
          const current: StoredInvitationLink | null = await store.invitationLinks.lockSlot(
            input.organizationId,
          );
          if (current === null) {
            return;
          }
          await store.invitationLinks.disable(input.organizationId);
          await store.audit.record(
            userAction({
              organizationId: input.organizationId,
              actorUserId: input.actorUserId,
              clientAddress: input.clientAddress,
              action: 'invitation-link.disabled',
              target: { type: 'invitation-link', id: current.link.id },
            }),
          );
        },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
