import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { RoleCounts } from '../../../../projections/members/role-counts.projection.js';
import type { OrganizationMemberCountsView } from '../../../../projections/organization-deletions/organization-member-counts-view.projection.js';
import type { GetOrganizationDeletionImpactInput } from './get-organization-deletion-impact.input.js';

/**
 * Class GetOrganizationDeletionImpact
 *
 * @description
 * Counts the people who lose access when the organization of the token is deleted
 * (`GET /internal/v1/organization/deletion-impact`), for its owner only, checked from the members
 * of this service: an actor who is not a member answers `404 organization.not-found`, another role
 * `403 organization.role-forbidden`. One `REPEATABLE READ READ ONLY` tenant snapshot, after the
 * access cut of the deletion. Emits nothing.
 */
export class GetOrganizationDeletionImpact {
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
   * Counts the members that take a seat and the guests.
   *
   * @param {GetOrganizationDeletionImpactInput} input - The actor and the organization.
   * @returns {Promise<OrganizationMemberCountsView>} The counts.
   * @throws {OrganizationRefusal} `organization-not-found` or `role-forbidden`.
   */
  public async execute(
    input: GetOrganizationDeletionImpactInput,
  ): Promise<OrganizationMemberCountsView> {
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<OrganizationMemberCountsView> => {
          const actor: Member | null = await store.members.findActiveOfUser(
            input.organizationId,
            input.actorUserId,
          );
          if (actor === null) {
            throw new OrganizationRefusal({ reason: 'organization-not-found' });
          }
          if (actor.role !== 'owner') {
            throw new RoleForbiddenError();
          }
          const counts: RoleCounts = await store.members.countByRole(input.organizationId);
          return { members: counts.owner + counts.admin + counts.member, guests: counts.guest };
        },
        { readOnly: true, isolationLevel: 'repeatable read' },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
