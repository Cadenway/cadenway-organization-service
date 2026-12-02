import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { OrganizationDeletion } from '../../../../../domain/aggregates/organization-deletion/organization-deletion.aggregate.js';
import type { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { ReplayRecord } from '../../../../models/replays/replay-record.model.js';
import type { ReplayScope } from '../../../../models/replays/replay-scope.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import { StaleLockSetError } from '../../../../models/transactions/stale-lock-set-error.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { OrganizationDeletionScheduledView } from '../../../../projections/organization-deletions/organization-deletion-scheduled-view.projection.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import { retryOnStaleLockSet } from '../../../../services/transactions/stale-lock-retry.service.js';
import { assertVersionMatches } from '../../../../services/versions/version-check.service.js';
import type { ScheduleOrganizationDeletionInput } from './schedule-organization-deletion.input.js';

/**
 * Class ScheduleOrganizationDeletion
 *
 * @description
 * Schedules the deletion of the organization of the token in 30 days
 * (`POST /internal/v1/organization/deletion`), with the checks in the order of the contract: the
 * owner only (`403 organization.role-forbidden`); the `Idempotency-Key` (`400` when missing or
 * malformed), whose live record replays the stored `202` while its deletion is still the pending
 * one, else `409 organization.deletion-replay-superseded`, and another body
 * `422 idempotency.key-reused`; the optional `If-Match` on the version of the organization (`400`
 * when malformed, `412`); the confirmation name
 * (`422 organization.deletion-confirmation-mismatch`); no pending deletion
 * (`409 organization.deletion-scheduled` with `deleteAt`).
 *
 * One tenant transaction then records the deletion, moves the version and the `deletionSequence`
 * of the organization, cancels a pending transfer of ownership
 * (`reason: organization-deletion-scheduled`, its event and audit entry; one already expired is
 * stored as expired without an event), disables the invitation link, locks the pending invitations
 * (their acceptance then reads the organization gone), records the audit entry
 * `organization.deletion-scheduled`, appends `organization.deletion-scheduled.v1` and the replay
 * record. From its commit the access cut refuses the organization. The transaction reaches an
 * organization whose deletion is already scheduled, for the replays and the `409`.
 *
 * Locks: first the lifecycle lock of the organization, exclusive, which waits for the writes in
 * flight (they hold it shared) and makes the later ones wait for the commit; then, in the global
 * order of the module (as a request of transfer): the directory entries of
 * the accounts it names (share), the owner's membership (share, so a request of transfer, which
 * locks it for update, runs before or after), the scoped key once the owner is checked (tried
 * once), the organization (`FOR NO KEY UPDATE`, which serializes two schedulings), the pending
 * deletion, the pending transfer, the slot of the invitation link, then the pending invitations.
 * The time of the request is read once all are held. A pending transfer whose recipient was not
 * among the entries held runs the work again (`StaleLockSetError`).
 */
export class ScheduleOrganizationDeletion {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the scheduling.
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
   * Schedules the deletion, or replays the answer of its key.
   *
   * @param {ScheduleOrganizationDeletionInput} input - The actor, the organization, the key, the
   * version and the confirmation.
   * @returns {Promise<OrganizationDeletionScheduledView>} The scheduled deletion.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`, `invalid-header`,
   * `idempotency-key-reused`, `idempotency-request-in-progress`,
   * `organization-deletion-replay-superseded`, `version-mismatch`,
   * `organization-deletion-confirmation-mismatch` or `organization-deletion-scheduled`.
   */
  public async execute(
    input: ScheduleOrganizationDeletionInput,
  ): Promise<OrganizationDeletionScheduledView> {
    try {
      return await retryOnStaleLockSet(() =>
        this.unitOfWork.runInRequestOrganization(
          (store: OrganizationsStore): Promise<OrganizationDeletionScheduledView> =>
            this.schedule(store, input),
          { reachInactive: true },
        ),
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }

  /**
   * Method schedule
   *
   * @description
   * The work of the tenant transaction.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {ScheduleOrganizationDeletionInput} input - The request.
   * @returns {Promise<OrganizationDeletionScheduledView>} The scheduled deletion.
   */
  private async schedule(
    store: OrganizationsStore,
    input: ScheduleOrganizationDeletionInput,
  ): Promise<OrganizationDeletionScheduledView> {
    const organizationId: string = input.organizationId;
    await store.organizationDeletions.lockTransitions(organizationId);
    const key: string | null =
      typeof input.idempotencyKey === 'string' ? input.idempotencyKey : null;
    const seen: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
      organizationId,
      false,
    );
    const held: string[] = [input.actorUserId, seen?.snapshot.toUserId]
      .filter((userId: string | undefined): userId is string => userId !== undefined)
      .map((userId: string): string => userId.toLowerCase());
    await store.audit.holdNames(held);
    const actor: Member | null = await store.members.findActiveOfUser(
      organizationId,
      input.actorUserId,
      'share',
    );
    if (actor === null) {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    if (actor.role !== 'owner') {
      throw new RoleForbiddenError();
    }
    if (key === null) {
      throw new OrganizationRefusal({
        reason: 'invalid-header',
        header: 'Idempotency-Key',
        code:
          typeof input.idempotencyKey === 'string' ? 'invalid_type' : input.idempotencyKey.issue,
      });
    }
    const scope: ReplayScope = {
      organizationId,
      actorUserId: input.actorUserId,
      operation: 'organization-deletion.schedule',
      key,
    };
    if (!(await store.requestReplays.lockKey(scope))) {
      throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
    }
    const organization: Organization | null =
      await store.organizations.findForChange(organizationId);
    if (organization === null || organization.snapshot.lifecycle === 'deleted') {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    const pending: OrganizationDeletion | null = await store.organizationDeletions.findPending(
      organizationId,
      true,
    );
    const request: string = input.confirmationName.trim();
    const replay: ReplayRecord | null = await store.requestReplays.findLive(scope, request);
    if (replay !== null) {
      if (!replay.sameRequest) {
        throw new OrganizationRefusal({ reason: 'idempotency-key-reused' });
      }
      if (pending?.id !== replay.resourceId) {
        throw new OrganizationRefusal({
          reason: 'organization-deletion-replay-superseded',
          deletionId: replay.resourceId,
        });
      }
      return JSON.parse(replay.response) as OrganizationDeletionScheduledView;
    }
    if (input.expectedVersion === 'malformed') {
      throw new OrganizationRefusal({
        reason: 'invalid-header',
        header: 'If-Match',
        code: 'invalid_format',
      });
    }
    assertVersionMatches(input.expectedVersion, organization.snapshot.version);
    organization.assertDeletionConfirmed(input.confirmationName);
    if (pending !== null) {
      throw new OrganizationRefusal({
        reason: 'organization-deletion-scheduled',
        deleteAt: pending.snapshot.deleteAt,
      });
    }
    const transfer: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
      organizationId,
      true,
    );
    if (transfer !== null && !held.includes(transfer.snapshot.toUserId.toLowerCase())) {
      throw new StaleLockSetError();
    }
    await store.invitationLinks.lockSlot(organizationId);
    await store.invitations.lockPending(organizationId);
    const now: Date = this.clock.now();
    const draft = OrganizationDeletion.schedule(actor, now);
    const scheduled: Organization = organization.scheduleDeletion();
    await store.organizations.update(scheduled);
    const deletion: OrganizationDeletion = await store.organizationDeletions.insert(draft);
    if (transfer !== null) {
      await this.endTransfer(store, transfer, input, now);
    }
    await store.invitationLinks.disable(organizationId);
    const deleteAt: string = deletion.snapshot.deleteAt.toISOString();
    await store.audit.record(
      userAction({
        organizationId,
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress,
        action: 'organization.deletion-scheduled',
        target: { type: 'organization', id: organizationId },
        details: { deleteAt },
      }),
    );
    await store.events.organizationDeletionScheduled(scheduled, deletion, input.actorUserId);
    const view: OrganizationDeletionScheduledView = { id: deletion.id, deleteAt };
    await store.requestReplays.record(scope, request, deletion.id, JSON.stringify(view));
    return view;
  }

  /**
   * Method endTransfer
   *
   * @description
   * Ends the pending transfer of ownership the scheduling cancels: with
   * `reason: organization-deletion-scheduled`, its event and its audit entry while pending;
   * stored as expired, silently, once its days passed. A cancellation of the deletion never brings
   * it back.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {OwnershipTransfer} transfer - The stored pending transfer, locked.
   * @param {ScheduleOrganizationDeletionInput} input - The request.
   * @param {Date} now - When it is scheduled.
   * @returns {Promise<void>} Resolves once ended.
   */
  private async endTransfer(
    store: OrganizationsStore,
    transfer: OwnershipTransfer,
    input: ScheduleOrganizationDeletionInput,
    now: Date,
  ): Promise<void> {
    if (!transfer.isPendingAt(now)) {
      await store.ownershipTransfers.update(transfer.expire(now));
      return;
    }
    const cancelled: OwnershipTransfer = transfer.cancel('organization-deletion-scheduled', now);
    await store.ownershipTransfers.update(cancelled);
    await store.events.ownershipTransferCancelled(cancelled, {
      type: 'user',
      id: input.actorUserId,
    });
    await store.audit.record(
      userAction({
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress,
        action: 'ownership-transfer.cancelled',
        target: { type: 'member', id: cancelled.snapshot.toMemberId },
        details: { reason: 'organization-deletion-scheduled' },
      }),
    );
  }
  // #endregion
}
