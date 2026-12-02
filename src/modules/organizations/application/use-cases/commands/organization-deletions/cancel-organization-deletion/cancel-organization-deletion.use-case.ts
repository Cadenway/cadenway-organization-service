import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import type { CancelOrganizationDeletionInput } from './cancel-organization-deletion.input.js';

/**
 * Class CancelOrganizationDeletion
 *
 * @description
 * Cancels a pending deletion of an organization the actor owns
 * (`POST /internal/v1/users/{userId}/organization-deletions/{deletionId}/cancellation`), before
 * `deleteAt` only: a deletion that does not exist, of an organization the actor does not own,
 * already ended, or past its `deleteAt` answers `404 organization-deletion.not-found`; a `userId`
 * other than the actor `404 user.not-found`. The deletion is located in a read-only system
 * transaction filtered on its id (a bounded exception of decision 9), then cancelled in the tenant
 * transaction of its organization: the deletion ends, the organization is `active` again with its
 * version, its `deletionSequence` and its `apiTokenGeneration` one more each, the audit entry
 * `organization.deletion-cancelled` is recorded and `organization.deletion-cancelled.v1` appended.
 *
 * Locks: the lifecycle lock of the organization (exclusive, as every deletion transition), the
 * actor's directory entry (share), the organization (`FOR NO KEY UPDATE`), then the
 * deletion (`FOR UPDATE`), the order of the scheduling and of the final deletion, so a cancellation
 * and the claim of the final deletion serialize: whichever commits first wins. The time is read
 * once both are held.
 */
export class CancelOrganizationDeletion {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the cancellation.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the request.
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
   * Cancels the deletion.
   *
   * @param {CancelOrganizationDeletionInput} input - The actor, the path and the deletion.
   * @returns {Promise<void>} Resolves once cancelled.
   * @throws {OrganizationRefusal} `user-not-found` or `organization-deletion-not-found`.
   */
  public async execute(input: CancelOrganizationDeletionInput): Promise<void> {
    if (input.userId.toLowerCase() !== input.actorUserId.toLowerCase()) {
      throw new OrganizationRefusal({ reason: 'user-not-found' });
    }
    try {
      const located: OrganizationDeletion | null = await this.unitOfWork.runAcrossOrganizations(
        (store: OrganizationsStore): Promise<OrganizationDeletion | null> =>
          store.organizationDeletions.locate(input.deletionId),
        { readOnly: true },
      );
      if (located?.snapshot.ownerUserId.toLowerCase() !== input.actorUserId.toLowerCase()) {
        throw new OrganizationRefusal({ reason: 'organization-deletion-not-found' });
      }
      await this.unitOfWork.runInOrganizationOfDeletion(
        located,
        input.actorUserId,
        (store: OrganizationsStore): Promise<void> => this.cancel(store, located, input),
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }

  /**
   * Method cancel
   *
   * @description
   * The work of the tenant transaction.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {OrganizationDeletion} located - The deletion as located.
   * @param {CancelOrganizationDeletionInput} input - The request.
   * @returns {Promise<void>} Resolves once cancelled.
   */
  private async cancel(
    store: OrganizationsStore,
    located: OrganizationDeletion,
    input: CancelOrganizationDeletionInput,
  ): Promise<void> {
    const organizationId: string = located.snapshot.organizationId;
    await store.organizationDeletions.lockTransitions(organizationId);
    await store.audit.holdNames([input.actorUserId.toLowerCase()]);
    const organization: Organization | null =
      await store.organizations.findForChange(organizationId);
    const deletion: OrganizationDeletion | null = await store.organizationDeletions.findForUpdate(
      organizationId,
      located.id,
    );
    if (organization === null || deletion === null) {
      throw new OrganizationRefusal({ reason: 'organization-deletion-not-found' });
    }
    const now: Date = this.clock.now();
    const cancelled: OrganizationDeletion = deletion.cancel(input.actorUserId, now);
    const restored: Organization = organization.cancelDeletion();
    await store.organizationDeletions.update(cancelled);
    await store.organizations.update(restored);
    await store.audit.record(
      userAction({
        organizationId,
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress,
        action: 'organization.deletion-cancelled',
        target: { type: 'organization', id: organizationId },
      }),
    );
    await store.events.organizationDeletionCancelled(restored, cancelled, input.actorUserId);
  }
  // #endregion
}
