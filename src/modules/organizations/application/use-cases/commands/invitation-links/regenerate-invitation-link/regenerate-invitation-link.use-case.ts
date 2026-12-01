import type { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { InvitationLinkDraft } from '../../../../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { InvitationLinkSecrets } from '../../../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { InvitationLinkView } from '../../../../projections/invitation-links/invitation-link-view.projection.js';
import { rotateInvitationLink } from '../../../../services/invitation-links/invitation-link-rotation.service.js';
import type { RegenerateInvitationLinkInput } from './regenerate-invitation-link.input.js';

/**
 * Class RegenerateInvitationLink
 *
 * @description
 * Gives the invitation link a new token and a new id, keeping its role, its domain and its number
 * of days, which start again now, and stops the previous token in the same transaction
 * (`POST /internal/v1/organization/invitation-link/regenerate`); `404 invitation-link.not-found`
 * without a link. Owner and admins only. Keyed: see `rotateInvitationLink`. Records
 * `invitation-link.regenerated`; emits nothing.
 */
export class RegenerateInvitationLink {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the regeneration.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the regeneration.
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
   * Regenerates the link, or replays the answer of its key.
   *
   * @param {RegenerateInvitationLinkInput} input - The actor, the organization and the key.
   * @returns {Promise<InvitationLinkView>} The link with its new token and expiry.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`,
   * `invitation-link-not-found`, `idempotency-key-reused`, `idempotency-request-in-progress` or
   * `invitation-link-replay-superseded`.
   */
  public async execute(input: RegenerateInvitationLinkInput): Promise<InvitationLinkView> {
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
              operation: 'invitation-link.regenerate',
              request: '{}',
              action: 'invitation-link.regenerated',
              next: (current: InvitationLink | null): InvitationLinkDraft => {
                if (current === null) {
                  throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
                }
                return current.regenerate(input.actorUserId, now);
              },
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
