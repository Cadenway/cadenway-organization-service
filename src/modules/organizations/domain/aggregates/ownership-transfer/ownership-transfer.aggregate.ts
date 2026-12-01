import { OwnershipTransferNotPendingError } from '../../errors/ownership-transfers/ownership-transfer-not-pending.error.js';
import { OwnershipTransferRecipientIneligibleError } from '../../errors/ownership-transfers/ownership-transfer-recipient-ineligible.error.js';
import { RoleForbiddenError } from '../../errors/members/role-forbidden.error.js';
import type { OwnershipTransferCancellation } from '../../value-objects/ownership-transfers/ownership-transfer-cancellation.value-object.js';
import type { OwnershipTransferDraft } from '../../value-objects/ownership-transfers/ownership-transfer-draft.value-object.js';
import type { OwnershipTransferState } from '../../value-objects/ownership-transfers/ownership-transfer-state.value-object.js';
import type { OwnershipTransferStatus } from '../../value-objects/ownership-transfers/ownership-transfer-status.value-object.js';
import type { Member } from '../member/member.aggregate.js';

/**
 * Constant VALIDITY_MS
 *
 * @description
 * How long a transfer may be accepted: 7 days ("{name} doit l’accepter sous 7 jours.").
 *
 * @type {number}
 */
const VALIDITY_MS: number = 7 * 86_400_000;

/**
 * Class OwnershipTransfer
 *
 * @description
 * A request of the owner that an admin or a member becomes the owner of the organization
 * ("Transférer la propriété", `openapi/public/organizations.yaml`): pending 7 days, until the
 * proposed owner accepts or declines it, the owner cancels or replaces it, or the proposed owner
 * stops being an admin or a member. An expired transfer ends without an event; its expiry is read
 * from `expiresAt`, never from a job.
 */
export class OwnershipTransfer {
  // #region Properties
  /**
   * Property state
   *
   * @description
   * The stored transfer.
   *
   * @type {OwnershipTransferState}
   * @readonly
   */
  private readonly state: OwnershipTransferState;

  /**
   * Property id
   *
   * @description
   * Id of the transfer.
   *
   * @type {string}
   */
  public get id(): string {
    return this.state.id;
  }

  /**
   * Property snapshot
   *
   * @description
   * The stored transfer.
   *
   * @type {OwnershipTransferState}
   */
  public get snapshot(): OwnershipTransferState {
    return this.state;
  }
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Keeps a stored transfer.
   *
   * @param {OwnershipTransferState} state - The stored transfer.
   * @constructor
   */
  private constructor(state: OwnershipTransferState) {
    this.state = state;
  }
  // #endregion

  // #region Methods
  /**
   * Method request
   *
   * @description
   * A new transfer from the owner to an admin or a member, valid 7 days from `now`.
   *
   * @param {Member} owner - The active membership of the owner who asks.
   * @param {Member} recipient - The active membership of the proposed owner.
   * @param {Date} now - When it is asked.
   * @returns {OwnershipTransferDraft} The transfer to store.
   * @throws {RoleForbiddenError} When the one who asks is not the owner.
   * @throws {OwnershipTransferRecipientIneligibleError} For a guest or the owner as recipient.
   */
  public static request(owner: Member, recipient: Member, now: Date): OwnershipTransferDraft {
    if (owner.role !== 'owner') {
      throw new RoleForbiddenError();
    }
    if (recipient.role !== 'admin' && recipient.role !== 'member') {
      throw new OwnershipTransferRecipientIneligibleError(recipient.role);
    }
    return {
      organizationId: owner.snapshot.organizationId,
      fromMemberId: owner.id,
      fromUserId: owner.userId,
      fromMemberVersion: owner.snapshot.version,
      toMemberId: recipient.id,
      toUserId: recipient.userId,
      toMemberVersion: recipient.snapshot.version,
      status: 'pending',
      reason: null,
      requestedAt: now,
      expiresAt: new Date(now.getTime() + VALIDITY_MS),
      answeredAt: null,
      version: 1,
    };
  }

  /**
   * Method restore
   *
   * @description
   * Rebuilds a stored transfer.
   *
   * @param {OwnershipTransferState} state - The stored transfer.
   * @returns {OwnershipTransfer} The transfer.
   */
  public static restore(state: OwnershipTransferState): OwnershipTransfer {
    return new OwnershipTransfer(state);
  }

  /**
   * Method statusAt
   *
   * @description
   * The status at an instant: a stored `pending` transfer is `expired` from `expiresAt` on.
   *
   * @param {Date} now - The instant.
   * @returns {OwnershipTransferStatus} The status.
   */
  public statusAt(now: Date): OwnershipTransferStatus {
    if (this.state.status === 'pending' && now.getTime() >= this.state.expiresAt.getTime()) {
      return 'expired';
    }
    return this.state.status;
  }

  /**
   * Method isPendingAt
   *
   * @description
   * Whether the proposed owner may still answer it.
   *
   * @param {Date} now - The instant.
   * @returns {boolean} Whether it is pending.
   */
  public isPendingAt(now: Date): boolean {
    return this.statusAt(now) === 'pending';
  }

  /**
   * Method accept
   *
   * @description
   * Its end by the acceptance of the proposed owner.
   *
   * @param {Date} now - When it is accepted.
   * @returns {OwnershipTransfer} The accepted transfer, at version 2.
   * @throws {OwnershipTransferNotPendingError} When it is no longer pending.
   */
  public accept(now: Date): OwnershipTransfer {
    return this.end('accepted', null, now);
  }

  /**
   * Method decline
   *
   * @description
   * Its end by the refusal of the proposed owner.
   *
   * @param {Date} now - When it is declined.
   * @returns {OwnershipTransfer} The declined transfer, at version 2.
   * @throws {OwnershipTransferNotPendingError} When it is no longer pending.
   */
  public decline(now: Date): OwnershipTransfer {
    return this.end('declined', null, now);
  }

  /**
   * Method cancel
   *
   * @description
   * Its end by the owner, a newer request or the ineligibility of the proposed owner.
   *
   * @param {OwnershipTransferCancellation} reason - Why.
   * @param {Date} now - When it is cancelled.
   * @returns {OwnershipTransfer} The cancelled transfer, at version 2.
   * @throws {OwnershipTransferNotPendingError} When it is no longer pending.
   */
  public cancel(reason: OwnershipTransferCancellation, now: Date): OwnershipTransfer {
    return this.end('cancelled', reason, now);
  }

  /**
   * Method followRecipient
   *
   * @description
   * The transfer after its proposed owner became an admin or a member again in a change this
   * release made (`ChangeMemberRole`): the contract keeps the transfer pending, so it now follows
   * that version of the membership.
   *
   * @param {Member} recipient - The membership of the proposed owner after the change.
   * @returns {OwnershipTransfer} The transfer.
   */
  public followRecipient(recipient: Member): OwnershipTransfer {
    return new OwnershipTransfer({ ...this.state, toMemberVersion: recipient.snapshot.version });
  }

  /**
   * Method isMadeAgainst
   *
   * @description
   * Whether the two memberships are still those the transfer was made against: the owner's at the
   * version of the request, still the owner, and the proposed owner's at the version the transfer
   * follows, still an admin or a member. A change made by a release without transfers (which never
   * cancels nor follows them), such as a demotion to guest and back, moves a version, so such a
   * transfer can no longer be accepted.
   *
   * @param {Member} owner - The owner's membership, locked.
   * @param {Member} recipient - The proposed owner's membership, locked.
   * @returns {boolean} Whether it still holds.
   */
  public isMadeAgainst(owner: Member, recipient: Member): boolean {
    return (
      owner.id === this.state.fromMemberId &&
      owner.role === 'owner' &&
      owner.snapshot.version === this.state.fromMemberVersion &&
      recipient.id === this.state.toMemberId &&
      (recipient.role === 'admin' || recipient.role === 'member') &&
      recipient.snapshot.version === this.state.toMemberVersion
    );
  }

  /**
   * Method expire
   *
   * @description
   * Stores the expiry of a transfer whose days passed, so a newer request may take its place;
   * nothing is published for it.
   *
   * @param {Date} now - The instant.
   * @returns {OwnershipTransfer} The expired transfer, at version 2.
   * @throws {OwnershipTransferNotPendingError} When it is not an expired pending transfer.
   */
  public expire(now: Date): OwnershipTransfer {
    if (this.state.status !== 'pending' || this.statusAt(now) !== 'expired') {
      throw new OwnershipTransferNotPendingError(this.statusAt(now));
    }
    return new OwnershipTransfer({ ...this.state, status: 'expired', version: 2 });
  }

  /**
   * Method end
   *
   * @description
   * Ends a pending transfer.
   *
   * @param {'accepted' | 'declined' | 'cancelled'} status - How it ends.
   * @param {OwnershipTransferCancellation | null} reason - Why it was cancelled.
   * @param {Date} now - When.
   * @returns {OwnershipTransfer} The ended transfer.
   * @throws {OwnershipTransferNotPendingError} When it is no longer pending.
   */
  private end(
    status: 'accepted' | 'declined' | 'cancelled',
    reason: OwnershipTransferCancellation | null,
    now: Date,
  ): OwnershipTransfer {
    if (!this.isPendingAt(now)) {
      throw new OwnershipTransferNotPendingError(this.statusAt(now));
    }
    return new OwnershipTransfer({ ...this.state, status, reason, answeredAt: now, version: 2 });
  }
  // #endregion
}
