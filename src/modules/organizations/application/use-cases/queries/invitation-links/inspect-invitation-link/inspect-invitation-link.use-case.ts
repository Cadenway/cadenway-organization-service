import type { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { isWellFormedInvitationLinkToken } from '../../../../../domain/policies/invitation-links/invitation-link-token.policy.js';
import type { InvitationLinkState } from '../../../../../domain/value-objects/invitation-links/invitation-link-state.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { InvitationLinkSecrets } from '../../../../ports/outbound/security/invitation-links/invitation-link-secrets.port.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { InvitationLinkPreviewView } from '../../../../projections/invitation-links/invitation-link-preview-view.projection.js';

/**
 * Class InspectInvitationLink
 *
 * @description
 * Tells the join page which organization a token is for, without using it
 * (`POST /internal/v1/invitation-links/inspection`, actor `anonymous` or `user`). A malformed
 * token answers `404 invitation-link.not-found` without a lookup; a well-formed one is found by its
 * keyed digest across organizations, in one read-only system transaction (a bounded exception of
 * decision 9, filtered on the digest, then on the organization it found): unknown, replaced or
 * disabled answers `404`, expired `409 invitation-link.expired`, before anything about the
 * organization.
 */
export class InspectInvitationLink {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the inspection.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The instant of the inspection.
   * @param {InvitationLinkSecrets} secrets - The digest of the tokens.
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
   * Reads the organization of a token.
   *
   * @param {string} token - The token as sent.
   * @returns {Promise<InvitationLinkPreviewView>} What the join page shows.
   * @throws {OrganizationRefusal} `invitation-link-not-found` or `invitation-link-expired`.
   */
  public async execute(token: string): Promise<InvitationLinkPreviewView> {
    if (!isWellFormedInvitationLinkToken(token)) {
      throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
    }
    const digest: string = this.secrets.digestOf(token);
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runAcrossOrganizations(
        async (store: OrganizationsStore): Promise<InvitationLinkPreviewView> => {
          const link: InvitationLink | null = await store.invitationLinks.locate(digest);
          if (link === null) {
            throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
          }
          link.assertWorksAt(now);
          const state: InvitationLinkState = link.snapshot;
          const organization: Organization | null = await store.organizations.find(
            state.organizationId,
          );
          if (organization === null) {
            throw new OrganizationRefusal({ reason: 'invitation-link-not-found' });
          }
          return {
            organization: {
              id: organization.id,
              name: organization.snapshot.name,
              slug: organization.snapshot.slug,
              description: organization.snapshot.description,
              memberCount: await store.members.countSeats(organization.id),
            },
            role: state.role,
            allowedEmailDomain: state.allowedEmailDomain,
            expiresAt: state.expiresAt,
          };
        },
        { readOnly: true },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
