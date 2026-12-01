import { assertManagesOrganization } from '../../../../../domain/policies/members/member-permissions.policy.js';
import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { StoredInvitationLink } from '../../../../models/invitation-links/stored-invitation-link.model.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { InvitationLinkSecrets } from '../../../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { InvitationLinkView } from '../../../../projections/invitation-links/invitation-link-view.projection.js';
import {
  asLinkRouteRefusal,
  invitationLinkViewOf,
} from '../../../../services/invitation-links/invitation-link-view.service.js';
import { requireActorMembership } from '../../../../services/members/actor-membership.service.js';
import type { GetInvitationLinkInput } from './get-invitation-link.input.js';

/**
 * Class GetInvitationLink
 *
 * @description
 * Reads the invitation link of the organization of the token, expired or not, with its token
 * opened, so the owner and the admins copy it again (`GET /internal/v1/organization/invitation-link`);
 * `404 invitation-link.not-found` without one. One tenant `REPEATABLE READ READ ONLY` snapshot holds
 * the role of the actor and the link together.
 */
export class GetInvitationLink {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the reading.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The instant that tells `active` from `expired`.
   * @param {InvitationLinkSecrets} secrets - The encryption at rest of the token.
   * @constructor
   */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
    private readonly secrets: InvitationLinkSecrets,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Reads the link.
   *
   * @param {GetInvitationLinkInput} input - The actor and the organization.
   * @returns {Promise<InvitationLinkView>} The link.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden` or
   * `invitation-link-not-found`.
   */
  public async execute(input: GetInvitationLinkInput): Promise<InvitationLinkView> {
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<InvitationLinkView> => {
          const actor: Member = await requireActorMembership(
            store,
            input.organizationId,
            input.actorUserId,
          );
          assertManagesOrganization(actor.role);
          const stored: StoredInvitationLink | null = await store.invitationLinks.find(
            input.organizationId,
          );
          // A token sealed with a retired key cannot be shown again: the link is gone until it is
          // created again.
          const token: string | null =
            stored === null ? null : this.secrets.open(stored.sealedToken);
          if (stored === null || token === null) {
            throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
          }
          return invitationLinkViewOf(store, stored, token, now);
        },
        // One snapshot for the role and the token: a demotion and a rotation that commit while the
        // read runs are either both seen (403) or neither (the previous token, which the actor was
        // allowed to read), never the new token to a former admin.
        { readOnly: true, isolationLevel: 'repeatable read' },
      );
    } catch (error) {
      throw asLinkRouteRefusal(toOrganizationRefusal(error));
    }
  }
  // #endregion
}
