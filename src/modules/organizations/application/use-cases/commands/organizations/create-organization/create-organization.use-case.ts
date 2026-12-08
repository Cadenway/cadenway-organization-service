import { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { distinctAddresses } from '../../../../../domain/policies/invitations/invitation-batch.policy.js';
import type { EmailAddress } from '../../../../../domain/value-objects/email/email-address.value-object.js';
import type { OrganizationDraft } from '../../../../../domain/value-objects/organizations/organization-draft.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { foundOrganization } from '../../../../services/organizations/organization-founding.service.js';
import type { CreateOrganizationInput } from './create-organization.input.js';
import type { CreateOrganizationOutput } from './create-organization.output.js';

/**
 * Class CreateOrganization
 *
 * @description
 * Creates an organization owned by the actor (`POST /internal/v1/organizations`), with the plan
 * `free`, its owner membership and the invitations of `inviteEmails` as `member`, in one system
 * transaction: the organization does not exist before it, so no tenant transaction can hold it.
 * The transaction writes the rows of that organization only and appends
 * `organization.created.v1`, `member.joined.v1` and one `invitation.issued.v1` per invited address;
 * any failure rolls all of it back. An actor the user directory does not know yet answers
 * `user-not-synchronized` and creates nothing.
 *
 * Each invited address takes one email of the daily allowance of the new organization: its entry
 * in the organization and sender ledgers commits with the invitation. A creation with no new
 * invitations does not consume the sender allowance.
 */
export class CreateOrganization {
  // #region Properties
  /**
   * Property unitOfWork
   *
   * @description
   * The transactions of the module.
   *
   * @type {OrganizationsUnitOfWork}
   * @readonly
   */
  private readonly unitOfWork: OrganizationsUnitOfWork;

  /**
   * Property clock
   *
   * @description
   * The time of the creation.
   *
   * @type {Clock}
   * @readonly
   */
  private readonly clock: Clock;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the creation.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the creation.
   * @constructor
   */
  public constructor(unitOfWork: OrganizationsUnitOfWork, clock: Clock) {
    this.unitOfWork = unitOfWork;
    this.clock = clock;
  }
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Creates the organization.
   *
   * @param {CreateOrganizationInput} input - The form and its creator.
   * @returns {Promise<CreateOrganizationOutput>} The organization and the invitation outcomes.
   * @throws {OrganizationRefusal} `invalid-field`, `slug-invalid`, `slug-reserved`, `slug-taken`
   * or `user-not-synchronized`.
   */
  public async execute(input: CreateOrganizationInput): Promise<CreateOrganizationOutput> {
    try {
      const now: Date = this.clock.now();
      const draft: OrganizationDraft = Organization.found(
        {
          name: input.name,
          slug: input.slug,
          teamSize: input.teamSize,
          primaryUse: input.primaryUse,
          ownerUserId: input.actorUserId,
        },
        now,
      );
      const addresses: EmailAddress[] = distinctAddresses(input.inviteEmails);
      return await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<CreateOrganizationOutput> =>
          foundOrganization(store, {
            actorUserId: input.actorUserId,
            clientAddress: input.clientAddress,
            draft,
            addresses,
            now,
          }),
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
