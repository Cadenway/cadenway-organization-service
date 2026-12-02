import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import type { OwnershipTransferState } from '../../../../../domain/value-objects/ownership-transfers/ownership-transfer-state.value-object.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import type { TransferAnswer } from '../../../../models/ownership-transfers/transfer-answer.model.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { OwnershipTransferView } from '../../../../projections/ownership-transfers/ownership-transfer-view.projection.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import {
  assertNotReservedForDeletion,
  locateProposedTransfer,
  lockProposedTransfer,
} from '../../../../services/ownership-transfers/proposed-transfer.service.js';
import { ownershipTransferViewOf } from '../../../../services/ownership-transfers/ownership-transfer-view.service.js';

/**
 * Type AcceptanceOutcome
 *
 * @description
 * What the transaction of an acceptance committed: the accepted transfer, or the cancellation of a
 * transfer no longer made against its memberships, whose refusal is answered after the commit.
 */
type AcceptanceOutcome =
  { readonly accepted: OwnershipTransferView } | { readonly refusal: OrganizationRefusal };

/**
 * Class AcceptOwnershipTransfer
 *
 * @description
 * Makes the proposed owner the owner of the organization of a transfer
 * (`POST /internal/v1/users/{userId}/ownership-transfers/{transferId}/accept`). After the checks of
 * `locateProposedTransfer`, in the tenant transaction of the organization of the transfer: the
 * directory entries of the actor and of the previous owner in share mode first (the audit names,
 * and the account-deletion fence: `404 ownership-transfer.not-found` for a reserved account); the
 * two memberships, as role changes, removals and logo writes lock them; the organization
 * `FOR NO KEY UPDATE`; then the transfer, which must still propose the actor and be pending at the
 * time read once all these are held (`409 ownership-transfer.not-pending` with `details.status`),
 * however long the request waited for them. Both memberships must still be those the transfer was
 * made against (`isMadeAgainst`: the versions captured at the request, or followed since, and the
 * roles); otherwise the transfer is cancelled (`reason: recipient-ineligible`, by the system) and
 * the acceptance answers `409 ownership-transfer.not-pending` with `details.status: cancelled`.
 * Then, together: the previous owner
 * becomes an admin (first, since one owner at most is active), the actor the owner, both versions
 * and the organization's move by one, the transfer is accepted,
 * `organization.ownership-transferred.v1` (never `member.role-changed.v1`) and the
 * `organization.ownership-transferred` audit entry, with the previous owner in its details.
 */
export class AcceptOwnershipTransfer {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the acceptance.
   *
   * @param {OrganizationsUnitOfWork} unitOfWork - The transactions of the module.
   * @param {Clock} clock - The time of the acceptance.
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
   * Accepts the transfer.
   *
   * @param {TransferAnswer} input - The actor, the account of the path and the transfer.
   * @returns {Promise<OwnershipTransferView>} The accepted transfer.
   * @throws {OrganizationRefusal} `user-not-found`, `ownership-transfer-not-found` or
   * `ownership-transfer-not-pending`.
   */
  public async execute(input: TransferAnswer): Promise<OwnershipTransferView> {
    try {
      const located: OwnershipTransfer = await locateProposedTransfer(this.unitOfWork, input);
      const outcome: AcceptanceOutcome = await this.unitOfWork.runInOrganizationOfTransfer(
        located,
        input.actorUserId,
        (store: OrganizationsStore): Promise<AcceptanceOutcome> =>
          this.accept(store, located, input),
      );
      if ('refusal' in outcome) {
        // Answered once its cancellation committed.
        throw outcome.refusal;
      }
      return outcome.accepted;
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }

  /**
   * Method accept
   *
   * @description
   * The work of the tenant transaction.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {OwnershipTransfer} located - The transfer located before it.
   * @param {TransferAnswer} input - The answer.
   * @returns {Promise<AcceptanceOutcome>} The accepted transfer, or the refusal of a transfer the
   * work cancelled.
   */
  private async accept(
    store: OrganizationsStore,
    located: OwnershipTransfer,
    input: TransferAnswer,
  ): Promise<AcceptanceOutcome> {
    const seen: OwnershipTransferState = located.snapshot;
    await store.audit.holdNames([input.actorUserId, seen.fromUserId]);
    await assertNotReservedForDeletion(store, input.actorUserId);
    // The memberships before the organization, the order of the logo writes and of the role
    // changes, then the transfer.
    const memberships: readonly Member[] = await store.members.lockActorAndTarget(
      seen.organizationId,
      input.actorUserId,
      seen.fromMemberId,
    );
    const organization: Organization | null = await store.organizations.findForChange(
      seen.organizationId,
    );
    // Judged under the lock every deletion transition takes first: an acceptance that waited for a
    // scheduling sees the organization gone and changes no ownership of it.
    if (organization !== null && !organization.isActive()) {
      throw new OrganizationRefusal({ reason: 'ownership-transfer-not-found' });
    }
    const transfer: OwnershipTransfer = await lockProposedTransfer(
      store,
      located,
      input.actorUserId,
    );
    // Read once every lock is held, on every attempt: an acceptance that waited past the expiry is
    // refused, and the answer is dated after the wait.
    const now: Date = this.clock.now();
    const accepted: OwnershipTransfer = transfer.accept(now);
    const recipient: Member | undefined = memberships.find(
      (member: Member): boolean => member.id === seen.toMemberId,
    );
    const owner: Member | undefined = memberships.find(
      (member: Member): boolean => member.id === seen.fromMemberId,
    );
    if (
      organization === null ||
      owner === undefined ||
      recipient === undefined ||
      !transfer.isMadeAgainst(owner, recipient) ||
      (recipient.role !== 'admin' && recipient.role !== 'member')
    ) {
      return this.invalidate(store, transfer, now);
    }
    const previousRole = recipient.role;
    const previousOwner: Member = owner.handOverOwnership();
    const newOwner: Member = recipient.becomeOwner();
    await store.members.update(previousOwner);
    await store.members.update(newOwner);
    const transferred: Organization = organization.transferOwnership(newOwner.userId);
    await store.organizations.update(transferred);
    await store.ownershipTransfers.update(accepted);
    await store.events.ownershipTransferred(
      transferred,
      accepted,
      newOwner,
      previousOwner,
      previousRole === 'admin' ? 'admin' : 'member',
    );
    await store.audit.record(
      userAction({
        organizationId: seen.organizationId,
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress,
        action: 'organization.ownership-transferred',
        target: { type: 'member', id: newOwner.id },
        details: { previousOwnerUserId: previousOwner.userId },
      }),
    );
    return { accepted: await ownershipTransferViewOf(store, accepted, now) };
  }

  /**
   * Method invalidate
   *
   * @description
   * Ends a transfer whose memberships are no longer those it was made against (a change a release
   * without transfers made, which neither cancelled nor followed it): it is cancelled with
   * `reason: recipient-ineligible` by the system, with its event and its audit entry, and the
   * acceptance answers `409 ownership-transfer.not-pending` with `details.status: cancelled` once
   * that commits.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {OwnershipTransfer} transfer - The locked pending transfer.
   * @param {Date} now - When it is found.
   * @returns {Promise<AcceptanceOutcome>} The refusal to answer after the commit.
   */
  private async invalidate(
    store: OrganizationsStore,
    transfer: OwnershipTransfer,
    now: Date,
  ): Promise<AcceptanceOutcome> {
    const cancelled: OwnershipTransfer = transfer.cancel('recipient-ineligible', now);
    await store.ownershipTransfers.update(cancelled);
    await store.events.ownershipTransferCancelled(cancelled, {
      type: 'system',
      id: 'organization-service',
    });
    await store.audit.record({
      organizationId: cancelled.snapshot.organizationId,
      action: 'ownership-transfer.cancelled',
      actor: { type: 'system', id: 'organization-service' },
      target: { type: 'member', id: cancelled.snapshot.toMemberId },
      ipAddress: null,
      details: { reason: 'recipient-ineligible' },
    });
    return {
      refusal: new OrganizationRefusal({
        reason: 'ownership-transfer-not-pending',
        status: 'cancelled',
      }),
    };
  }
  // #endregion
}
