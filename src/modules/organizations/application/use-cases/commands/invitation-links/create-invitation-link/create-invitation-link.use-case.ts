import { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { InvitationLinkDraft } from '../../../../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { InvitationLinkSecrets } from '../../../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { InvitationLinkView } from '../../../../projections/invitation-links/invitation-link-view.projection.js';
import { rotateInvitationLink } from '../../../../services/invitation-links/invitation-link-rotation.service.js';
import type { CreateInvitationLinkInput } from './create-invitation-link.input.js';

/**
 * Class CreateInvitationLink
 *
 * @description
 * Creates the invitation link of the organization of the token with a new token and a new id,
 * replacing any previous link, expired or not, whose token stops working in the same transaction
 * (`POST /internal/v1/organization/invitation-link`). Owner and admins only. Keyed: see
 * `rotateInvitationLink`. Records `invitation-link.created`; emits nothing.
 */
export class CreateInvitationLink {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the creation.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the creation.
   * @param {InvitationLinkSecrets} secrets - The tokens and the encryption at rest.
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
   * Creates the link, or replays the answer of its key.
   *
   * @param {CreateInvitationLinkInput} input - The actor, the organization, the key and the
   * settings.
   * @returns {Promise<InvitationLinkView>} The new link.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`,
   * `idempotency-key-reused`, `idempotency-request-in-progress` or
   * `invitation-link-replay-superseded`.
   */
  public async execute(input: CreateInvitationLinkInput): Promise<InvitationLinkView> {
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runInRequestOrganization(
        (store: OrganizationsStore): Promise<InvitationLinkView> =>
          rotateInvitationLink(
            store,
            this.secrets,
            {
              organizationId: input.organizationId,
              actorUserId: input.actorUserId,
              clientAddress: input.clientAddress,
              idempotencyKey: input.idempotencyKey,
              operation: 'invitation-link.create',
              request: JSON.stringify([input.role, input.validityDays, input.allowedEmailDomain]),
              action: 'invitation-link.created',
              next: (): InvitationLinkDraft =>
                InvitationLink.issue(
                  input.organizationId,
                  {
                    role: input.role,
                    validityDays: input.validityDays,
                    allowedEmailDomain: input.allowedEmailDomain,
                  },
                  input.actorUserId,
                  now,
                ),
            },
            now,
          ),
      );
    } catch (error) {
      if (this.unitOfWork.lockTimedOut(error)) {
        throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
      }
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
