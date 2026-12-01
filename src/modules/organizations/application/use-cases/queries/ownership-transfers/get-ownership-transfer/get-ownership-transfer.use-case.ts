import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { OwnershipTransferView } from '../../../../projections/ownership-transfers/ownership-transfer-view.projection.js';
import { requireActorMembership } from '../../../../services/members/actor-membership.service.js';
import { ownershipTransferViewOf } from '../../../../services/ownership-transfers/ownership-transfer-view.service.js';
import type { GetOwnershipTransferInput } from './get-ownership-transfer.input.js';

/**
 * Class GetOwnershipTransfer
 *
 * @description
 * Reads the latest transfer of the organization of the token while it is pending or expired
 * (`GET /internal/v1/organization/ownership-transfer`); once accepted, declined or cancelled, or
 * without one, `404 ownership-transfer.not-found`. The owner only. One tenant
 * `REPEATABLE READ READ ONLY` snapshot holds the role of the actor and the transfer together.
 */
export class GetOwnershipTransfer {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the reading.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The instant that tells `pending` from `expired`.
   * @constructor
   */
  public constructor(
    private readonly unitOfWork: OrganizationsUnitOfWork,
    private readonly clock: Clock,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method execute
   *
   * @description
   * Reads the transfer.
   *
   * @param {GetOwnershipTransferInput} input - The actor and the organization.
   * @returns {Promise<OwnershipTransferView>} The pending or expired transfer.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden` or
   * `ownership-transfer-not-found`.
   */
  public async execute(input: GetOwnershipTransferInput): Promise<OwnershipTransferView> {
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runInRequestOrganization(
        async (store: OrganizationsStore): Promise<OwnershipTransferView> => {
          const actor: Member = await requireActorMembership(
            store,
            input.organizationId,
            input.actorUserId,
          );
          if (actor.role !== 'owner') {
            throw new RoleForbiddenError();
          }
          // The stored pending transfer is the latest by construction (a newer request replaces
          // it); without one, the most recently inserted.
          const latest: OwnershipTransfer | null =
            (await store.ownershipTransfers.findPending(input.organizationId, false)) ??
            (await store.ownershipTransfers.findLatest(input.organizationId));
          const status = latest?.statusAt(now);
          if (latest === null || (status !== 'pending' && status !== 'expired')) {
            throw new OrganizationRefusal({ reason: 'ownership-transfer-not-found' });
          }
          return ownershipTransferViewOf(store, latest, now);
        },
        // One snapshot for the role and the transfer: never a transfer requested after the actor
        // stopped being the owner.
        { readOnly: true, isolationLevel: 'repeatable read' },
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }
  // #endregion
}
