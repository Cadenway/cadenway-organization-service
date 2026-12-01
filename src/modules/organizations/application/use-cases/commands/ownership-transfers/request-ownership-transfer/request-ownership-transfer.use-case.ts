import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { ReplayRecord } from '../../../../models/replays/replay-record.model.js';
import type { ReplayScope } from '../../../../models/replays/replay-scope.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import { StaleLockSetError } from '../../../../models/transactions/stale-lock-set-error.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { MemberView } from '../../../../projections/members/member-view.projection.js';
import type { OwnershipTransferView } from '../../../../projections/ownership-transfers/ownership-transfer-view.projection.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import { assertFreshKeyedWriteAvailable } from '../../../../services/replays/fresh-keyed-write.service.js';
import { senderNameOf } from '../../../../services/invitations/sender-name.service.js';
import { ownershipTransferViewOf } from '../../../../services/ownership-transfers/ownership-transfer-view.service.js';
import { retryOnStaleLockSet } from '../../../../services/transactions/stale-lock-retry.service.js';
import { assertVersionMatches } from '../../../../services/versions/version-check.service.js';
import type { RequestOwnershipTransferInput } from './request-ownership-transfer.input.js';

/**
 * Class RequestOwnershipTransfer
 *
 * @description
 * Creates a pending transfer of the organization of the token to an admin or a member, valid 7
 * days (`POST /internal/v1/organization/ownership-transfer`), with the checks in the order of the
 * contract: the owner only (`403 organization.role-forbidden`); the `Idempotency-Key` (`400` when
 * missing or malformed), whose live record replays the stored `201` while its transfer is still the
 * pending one, else `409 ownership-transfer.replay-superseded`, and another body
 * `422 idempotency.key-reused`; the optional `If-Match` on the version of the organization (`400`
 * when malformed, `412`); the member (`404 member.not-found`); an admin or a member, never a guest
 * nor the owner (`422 ownership-transfer.recipient-ineligible`). A pending transfer is cancelled in
 * the same transaction with `reason: replaced`, one already expired is stored as expired without an
 * event. The transfer, `organization.ownership-transfer-requested.v1`, the audit entries and the
 * replay record commit together. The recent authentication of the session is the gateway's.
 *
 * Locks, in the global order of the module: the directory entries of the accounts it names
 * (share), the memberships of the actor and the recipient (`FOR UPDATE`: the owner's serializes the
 * requests of one organization), the scoped key once the owner is checked (tried once: a retry while
 * the request of the same key runs answers `409 idempotency.request-in-progress` at once), the
 * organization (`FOR NO KEY UPDATE`, whose locked version `If-Match` is judged on), then the
 * pending transfer. The transfer
 * keeps the versions of both memberships (`fromMemberVersion`, `toMemberVersion`). The time of the
 * request is read once all are held. A pending transfer whose recipient was not among the entries
 * held runs the work again (`StaleLockSetError`).
 */
export class RequestOwnershipTransfer {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the ports of the request.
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
   * Requests the transfer, or replays the answer of its key.
   *
   * @param {RequestOwnershipTransferInput} input - The actor, the organization, the key and the
   * proposed member.
   * @returns {Promise<OwnershipTransferView>} The pending transfer.
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`, `invalid-header`,
   * `idempotency-key-reused`, `idempotency-request-in-progress`,
   * `ownership-transfer-replay-superseded`, `version-mismatch`, `member-not-found` or
   * `ownership-transfer-recipient-ineligible`.
   */
  public async execute(input: RequestOwnershipTransferInput): Promise<OwnershipTransferView> {
    try {
      return await retryOnStaleLockSet(() =>
        this.unitOfWork.runInRequestOrganization(
          (store: OrganizationsStore): Promise<OwnershipTransferView> => this.request(store, input),
        ),
      );
    } catch (error) {
      throw toOrganizationRefusal(error);
    }
  }

  /**
   * Method request
   *
   * @description
   * The work of the tenant transaction.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {RequestOwnershipTransferInput} input - The request.
   * @returns {Promise<OwnershipTransferView>} The pending transfer.
   */
  private async request(
    store: OrganizationsStore,
    input: RequestOwnershipTransferInput,
  ): Promise<OwnershipTransferView> {
    const organizationId: string = input.organizationId;
    const key: string | null =
      typeof input.idempotencyKey === 'string' ? input.idempotencyKey : null;
    const scope: ReplayScope | null =
      key === null
        ? null
        : {
            organizationId,
            actorUserId: input.actorUserId,
            operation: 'ownership-transfer.request',
            key,
          };
    const target: MemberView | null = await store.members.view(organizationId, input.memberId);
    const seen: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
      organizationId,
      false,
    );
    const held: string[] = [input.actorUserId, target?.userId, seen?.snapshot.toUserId]
      .filter((userId: string | undefined): userId is string => userId !== undefined)
      .map((userId: string): string => userId.toLowerCase());
    await store.audit.holdNames(held);
    // The memberships serialize the requests of one organization (each locks its only owner's), as
    // the acceptance, the role changes and the logo writes lock them, before the organization.
    const rows: readonly Member[] = await store.members.lockActorAndTarget(
      organizationId,
      input.actorUserId,
      input.memberId,
    );
    const actor: Member | undefined = rows.find(
      (row: Member): boolean => row.userId === input.actorUserId.toLowerCase(),
    );
    if (actor === undefined) {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    if (actor.role !== 'owner') {
      throw new RoleForbiddenError();
    }
    if (scope === null) {
      throw new OrganizationRefusal({
        reason: 'invalid-header',
        header: 'Idempotency-Key',
        code:
          typeof input.idempotencyKey === 'string' ? 'invalid_type' : input.idempotencyKey.issue,
      });
    }
    // Tried without waiting, once the actor is known to be the owner: a retry while the request of
    // its key runs is told so at once (that request holds the owner's membership too, so a retry
    // that reaches this point finds it committed and replays).
    if (!(await store.requestReplays.lockKey(scope))) {
      throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
    }
    // Locked before the pending transfer and held until the commit, so `If-Match` is judged on the
    // version the transfer commits against, and the name the event carries is current.
    const organization: Organization | null =
      await store.organizations.findForChange(organizationId);
    if (organization === null) {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    const pending: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
      organizationId,
      true,
    );
    if (pending !== null && !held.includes(pending.snapshot.toUserId.toLowerCase())) {
      throw new StaleLockSetError();
    }
    const now: Date = this.clock.now();
    const request: string = input.memberId.toLowerCase();
    const replay: ReplayRecord | null = await store.requestReplays.findLive(scope, request);
    if (replay !== null) {
      if (!replay.sameRequest) {
        throw new OrganizationRefusal({ reason: 'idempotency-key-reused' });
      }
      if (pending?.id !== replay.resourceId || !pending.isPendingAt(now)) {
        throw new OrganizationRefusal({
          reason: 'ownership-transfer-replay-superseded',
          transferId: replay.resourceId,
        });
      }
      return JSON.parse(replay.response) as OwnershipTransferView;
    }
    if (input.expectedVersion === 'malformed') {
      throw new OrganizationRefusal({
        reason: 'invalid-header',
        header: 'If-Match',
        code: 'invalid_format',
      });
    }
    assertVersionMatches(input.expectedVersion, organization.snapshot.version);
    const recipient: Member | undefined = rows.find((row: Member): boolean => row.id === request);
    if (recipient === undefined) {
      throw new OrganizationRefusal({ reason: 'member-not-found' });
    }
    const draft = OwnershipTransfer.request(actor, recipient, now);
    await assertFreshKeyedWriteAvailable(store, scope);
    if (pending !== null) {
      await this.endPrevious(store, pending, input, now);
    }
    const transfer: OwnershipTransfer = await store.ownershipTransfers.insert(draft);
    await store.events.ownershipTransferRequested(transfer, {
      requesterName: await senderNameOf(store, actor.userId),
      recipientRole: recipient.role,
      organizationName: organization.snapshot.name,
    });
    await store.audit.record(
      userAction({
        organizationId,
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress,
        action: 'ownership-transfer.requested',
        target: { type: 'member', id: recipient.id },
      }),
    );
    const view: OwnershipTransferView = await ownershipTransferViewOf(store, transfer, now);
    await store.requestReplays.record(scope, request, transfer.id, JSON.stringify(view));
    return view;
  }

  /**
   * Method endPrevious
   *
   * @description
   * Ends the transfer the new one replaces: cancelled with `reason: replaced` while pending, with
   * its event and its audit entry; stored as expired, silently, once its days passed.
   *
   * @param {OrganizationsStore} store - The store of the transaction.
   * @param {OwnershipTransfer} previous - The stored pending transfer, locked.
   * @param {RequestOwnershipTransferInput} input - The request.
   * @param {Date} now - When it is asked.
   * @returns {Promise<void>} Resolves once ended.
   */
  private async endPrevious(
    store: OrganizationsStore,
    previous: OwnershipTransfer,
    input: RequestOwnershipTransferInput,
    now: Date,
  ): Promise<void> {
    if (!previous.isPendingAt(now)) {
      await store.ownershipTransfers.update(previous.expire(now));
      return;
    }
    const replaced: OwnershipTransfer = previous.cancel('replaced', now);
    await store.ownershipTransfers.update(replaced);
    await store.events.ownershipTransferCancelled(replaced, {
      type: 'user',
      id: input.actorUserId,
    });
    await store.audit.record(
      userAction({
        organizationId: input.organizationId,
        actorUserId: input.actorUserId,
        clientAddress: input.clientAddress,
        action: 'ownership-transfer.cancelled',
        target: { type: 'member', id: replaced.snapshot.toMemberId },
        details: { reason: 'replaced' },
      }),
    );
  }
  // #endregion
}
