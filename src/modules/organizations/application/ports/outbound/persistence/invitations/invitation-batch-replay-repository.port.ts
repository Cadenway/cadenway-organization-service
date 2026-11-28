import type { InvitationBatchRequest } from '../../../../../domain/value-objects/invitations/invitation-batch-request.value-object.js';
import type { KeyedInvitationBatchUsage } from '../../../../../domain/value-objects/invitations/keyed-invitation-batch-usage.value-object.js';
import type { InvitationBatchReplayKey } from '../../../../models/invitations/invitation-batch-replay-key.model.js';
import type { InvitationBatchReplay } from '../../../../models/invitations/invitation-batch-replay.model.js';
import type { LeaseDeadline } from '../../../../models/invitations/lease-deadline.model.js';
import type { StoredInvitationBatch } from '../../../../models/invitations/stored-invitation-batch.model.js';

/**
 * Interface InvitationBatchReplayRepository
 *
 * @description
 * The keys of the invitation batches sent with an `Idempotency-Key`: first a reservation, taken
 * and committed in a short transaction of its own before the batch runs, then, in the transaction
 * of the batch, the record of its `200` outcome, replayed for 24 hours. A record keeps a fingerprint
 * of its batch, never its addresses, and the body to replay, which lists them, until it expires.
 * Every instant is read on the clock of the store, at the moment of the statement.
 */
export interface InvitationBatchReplayRepository {
  // #region Methods
  /**
   * Method findLive
   *
   * @description
   * The live reservation or record of a key, compared with the batch of the request, with the
   * actor's current role, or `null`. One statement, one snapshot, no row lock: a membership locked
   * by a role change or a removal in progress never makes the read wait.
   *
   * @param {InvitationBatchReplayKey} key - The scoped key.
   * @param {InvitationBatchRequest} request - The batch of the request.
   * @returns {Promise<StoredInvitationBatch | null>} The reservation or record.
   */
  findLive(
    key: InvitationBatchReplayKey,
    request: InvitationBatchRequest,
  ): Promise<StoredInvitationBatch | null>;

  /**
   * Method lockOrganization
   *
   * @description
   * Takes the `for key share` lock on the organization that the reservation's foreign key needs,
   * under the normal lock timeout of the role, until the end of the transaction. To call before
   * `tryLockBudget` and `reserve`, in their transaction.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<void>} Resolves once the lock is held.
   */
  lockOrganization(organizationId: string): Promise<void>;

  /**
   * Method tryLockBudget
   *
   * @description
   * Tries, without waiting, the transaction lock that serializes the reservations of the
   * organization, so that the check of its replay record budget and the reservation of a key are
   * one step. Only reservation steps take it, never a running batch. To call after
   * `lockOrganization` and before `usage` and `reserve`, in their transaction.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<boolean>} `true` once it is held; `false` when another admission of the
   * organization holds it, and the transaction should end at once.
   */
  tryLockBudget(organizationId: string): Promise<boolean>;

  /**
   * Method usage
   *
   * @description
   * What the organization holds of its replay record budget, read up to the budget only: its
   * reservations under a live lease, then the expiries of its newest records still inside their
   * 24 hours, no more than the places the reservations leave (`keyedInvitationBatchStoredToRead`).
   * A reservation past its lease never counts: its batch can no longer store its record
   * (`complete`). First deletes, without waiting, abandoned reservations nobody holds, to keep the
   * table small. Index-backed and bounded by a small multiple of the budget whatever the
   * organization holds.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {number} budget - The replay record budget.
   * @returns {Promise<KeyedInvitationBatchUsage>} The usage, on the clock of the store.
   */
  usage(organizationId: string, budget: number): Promise<KeyedInvitationBatchUsage>;

  /**
   * Method reserve
   *
   * @description
   * Reserves the key for the batch, with a lease of `INVITATION_BATCH_LEASE_MS`, unless a live
   * reservation or record of the key exists; a row whose time ran out (a crashed holder's lease, an
   * expired record) is taken over. One atomic statement, decided by the primary key: of two
   * requests that reserve one key, the second answers once the first's transaction ends. Runs
   * after `lockOrganization`, in the same transaction.
   *
   * @param {InvitationBatchReplayKey} key - The scoped key.
   * @param {InvitationBatchRequest} request - The batch of the request.
   * @returns {Promise<string | null>} The id of the lease, or `null` when the key is live.
   */
  reserve(key: InvitationBatchReplayKey, request: InvitationBatchRequest): Promise<string | null>;

  /**
   * Method bound
   *
   * @description
   * Bounds the transaction of the batch by the lease of `leaseId`, as its reservation committed
   * it, never renewed: the batch's statements and pauses may not run past the lease's end less
   * `INVITATION_BATCH_COMMIT_MARGIN_MS`, unless the role's own timeout is shorter, which then governs.
   * The first statement of the batch's transaction.
   *
   * @param {InvitationBatchReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the batch holds.
   * @returns {Promise<LeaseDeadline | null>} Where the lease governs the timeouts, or `null` when the
   * lease is no longer the batch's, or has no time left before the margin.
   */
  bound(key: InvitationBatchReplayKey, leaseId: string): Promise<LeaseDeadline | null>;

  /**
   * Method complete
   *
   * @description
   * Turns the reservation of `leaseId` into the record of the batch, replayed for
   * `INVITATION_BATCH_REPLAY_MS` from now, in the transaction of the batch, as its last statement,
   * and only while the lease as committed still has `INVITATION_BATCH_COMMIT_MARGIN_MS` or more to
   * run; first deletes a bounded number of expired rows of the organization.
   *
   * @param {InvitationBatchReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the batch holds.
   * @param {InvitationBatchReplay} replay - The batch and its outcome.
   * @returns {Promise<boolean>} `false` when the lease is no longer the batch's, or too close to its
   * end: the batch must then roll back.
   */
  complete(
    key: InvitationBatchReplayKey,
    leaseId: string,
    replay: InvitationBatchReplay,
  ): Promise<boolean>;

  /**
   * Method release
   *
   * @description
   * Deletes the reservation of `leaseId`, so the key can run again at once; nothing when the lease
   * is no longer there.
   *
   * @param {InvitationBatchReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the batch held.
   * @returns {Promise<void>} Resolves once deleted.
   */
  release(key: InvitationBatchReplayKey, leaseId: string): Promise<void>;
  // #endregion
}
