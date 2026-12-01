import type { Member } from '../../../../../domain/aggregates/member/member.aggregate.js';
import type { Organization } from '../../../../../domain/aggregates/organization/organization.aggregate.js';
import { OwnershipTransfer } from '../../../../../domain/aggregates/ownership-transfer/ownership-transfer.aggregate.js';
import { RoleForbiddenError } from '../../../../../domain/errors/members/role-forbidden.error.js';
import { toOrganizationRefusal } from '../../../../mappers/refusals/organization-refusal.mapper.js';
import { OrganizationRefusal } from '../../../../models/refusals/organization-refusal.model.js';
import type { ReplayRecord } from '../../../../models/replays/replay-record.model.js';
import type { ReplayScope } from '../../../../models/replays/replay-scope.model.js';
import type { OrganizationsStore } from '../../../../models/transactions/organizations-store.model.js';
import type { Clock } from '../../../../ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import type { MemberView } from '../../../../projections/members/member-view.projection.js';
import type { OwnershipTransferView } from '../../../../projections/ownership-transfers/ownership-transfer-view.projection.js';
import { userAction } from '../../../../services/audit/user-action.service.js';
import { senderNameOf } from '../../../../services/invitations/sender-name.service.js';
import { ownershipTransferViewOf } from '../../../../services/ownership-transfers/ownership-transfer-view.service.js';
import { assertVersionMatches } from '../../../../services/versions/version-check.service.js';
import type { RequestOwnershipTransferInput } from './request-ownership-transfer.input.js';

/**
 * Class RequestOwnershipTransfer
 *
 * @description
 * Creates a pending transfer of the organization of the token to an admin or a member, valid 7
 * days (`POST /internal/v1/organization/ownership-transfer`), with the checks in the order of the
 * contract: the owner only (`403 organization.role-forbidden`); the `Idempotency-Key`, whose live
 * record replays the stored `201` while its transfer is still the pending one, else
 * `409 ownership-transfer.replay-superseded`, and another body `422 idempotency.key-reused`; the
 * optional `If-Match` on the version of the organization (`412`); the member
 * (`404 member.not-found`); an admin or a member, never a guest nor the owner
 * (`422 ownership-transfer.recipient-ineligible`). A pending transfer is cancelled in the same
 * transaction with `reason: replaced`, one already expired is stored as expired without an event.
 * The transfer, `organization.ownership-transfer-requested.v1`, the audit entries and the replay
 * record commit together. The recent authentication of the session is the gateway's.
 *
 * Locks, in this order: the directory entries of the accounts it names (share), the organization
 * (`FOR UPDATE`, which serializes the requests of one organization and keeps its version), the
 * memberships of the actor and of the recipient, then the pending transfer.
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
   * @throws {OrganizationRefusal} `organization-not-found`, `role-forbidden`,
   * `idempotency-key-reused`, `idempotency-request-in-progress`,
   * `ownership-transfer-replay-superseded`, `version-mismatch`, `member-not-found` or
   * `ownership-transfer-recipient-ineligible`.
   */
  public async execute(input: RequestOwnershipTransferInput): Promise<OwnershipTransferView> {
    const now: Date = this.clock.now();
    try {
      return await this.unitOfWork.runInRequestOrganization(
        (store: OrganizationsStore): Promise<OwnershipTransferView> =>
          this.request(store, input, now),
      );
    } catch (error) {
      if (this.unitOfWork.lockTimedOut(error)) {
        throw new OrganizationRefusal({ reason: 'idempotency-request-in-progress' });
      }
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
   * @param {Date} now - When it is asked.
   * @returns {Promise<OwnershipTransferView>} The pending transfer.
   */
  private async request(
    store: OrganizationsStore,
    input: RequestOwnershipTransferInput,
    now: Date,
  ): Promise<OwnershipTransferView> {
    const organizationId: string = input.organizationId;
    const target: MemberView | null = await store.members.view(organizationId, input.memberId);
    const previous: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
      organizationId,
      false,
    );
    await store.audit.holdNames(
      [input.actorUserId, target?.userId, previous?.snapshot.toUserId].filter(
        (userId: string | undefined): userId is string => userId !== undefined,
      ),
    );
    const organization: Organization | null =
      await store.organizations.findForUpdate(organizationId);
    const rows: readonly Member[] = await store.members.lockActorAndTarget(
      organizationId,
      input.actorUserId,
      input.memberId,
    );
    const actor: Member | undefined = rows.find(
      (row: Member): boolean => row.userId === input.actorUserId.toLowerCase(),
    );
    if (organization === null || actor === undefined) {
      throw new OrganizationRefusal({ reason: 'organization-not-found' });
    }
    if (actor.role !== 'owner') {
      throw new RoleForbiddenError();
    }
    const scope: ReplayScope = {
      organizationId,
      actorUserId: input.actorUserId,
      operation: 'ownership-transfer.request',
      key: input.idempotencyKey,
    };
    const request: string = input.memberId.toLowerCase();
    const replay: ReplayRecord | null = await store.requestReplays.findLive(scope, request);
    const pending: OwnershipTransfer | null = await store.ownershipTransfers.findPending(
      organizationId,
      true,
    );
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
    assertVersionMatches(input.expectedVersion, organization.snapshot.version);
    const recipient: Member | undefined = rows.find((row: Member): boolean => row.id === request);
    if (recipient === undefined) {
      throw new OrganizationRefusal({ reason: 'member-not-found' });
    }
    const draft = OwnershipTransfer.request(actor, recipient, now);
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
