import type { KeyedOrganizationCreationUsage } from '../../../../../domain/value-objects/organizations/keyed-organization-creation-usage.value-object.js';
import type { OrganizationCreationRequest } from '../../../../../domain/value-objects/organizations/organization-creation-request.value-object.js';
import type { LeaseDeadline } from '../../../../models/invitations/lease-deadline.model.js';
import type { KeyedCreationAnswer } from '../../../../models/organizations/keyed-creation-answer.model.js';
import type { OrganizationCreationReplayKey } from '../../../../models/organizations/organization-creation-replay-key.model.js';
import type { StoredOrganizationCreation } from '../../../../models/organizations/stored-organization-creation.model.js';

/**
 * Interface OrganizationCreationReplayRepository
 *
 * @description
 * The keys of the keyed creations of organizations (`POST /internal/v1/organization-creations`),
 * scoped to their acting user: first a reservation, taken and committed in a short system
 * transaction of its own before the creation runs, then, in the transaction of the creation, the
 * record of its first final answer, a `201` or a final refusal, replayed for 24 hours. A record keeps
 * a fingerprint of its request, never the request, and the answer to replay. Every instant is read
 * on the clock of the store, at the moment of the statement.
 */
export interface OrganizationCreationReplayRepository {
  // #region Methods
  /**
   * Method findLive
   *
   * @description
   * The live reservation or record of a key, compared with the request at hand, or `null`. One
   * statement, no lock.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {OrganizationCreationRequest} request - The request at hand.
   * @returns {Promise<StoredOrganizationCreation | null>} The reservation or record.
   */
  findLive(
    key: OrganizationCreationReplayKey,
    request: OrganizationCreationRequest,
  ): Promise<StoredOrganizationCreation | null>;

  /**
   * Method tryLockBudget
   *
   * @description
   * Tries, without waiting, the transaction lock that serializes the reservations of the user, so
   * that the check of the replay record budget and the reservation of a key are one step. Only
   * reservation steps take it, never a running creation.
   *
   * @param {string} actorUserId - The user.
   * @returns {Promise<boolean>} `true` once held; `false` when another admission of the user holds
   * it, and the transaction should end at once.
   */
  tryLockBudget(actorUserId: string): Promise<boolean>;

  /**
   * Method usage
   *
   * @description
   * What the user holds of the replay record budget, read up to the budget only: reservations
   * under a live lease, then the expiries of the newest live records, no more than the places the
   * reservations leave. First deletes, without waiting, a bounded number of abandoned reservations
   * nobody holds. To call under `tryLockBudget`.
   *
   * @param {string} actorUserId - The user.
   * @param {number} budget - The replay record budget.
   * @returns {Promise<KeyedOrganizationCreationUsage>} The usage, on the clock of the store.
   */
  usage(actorUserId: string, budget: number): Promise<KeyedOrganizationCreationUsage>;

  /**
   * Method reserve
   *
   * @description
   * Reserves the key for the request, with a lease of `KEYED_ORGANIZATION_CREATION_LEASE_MS`,
   * unless a row of the key is live or held by another transaction; a row whose time ran out and
   * that nobody holds is taken over. To call under `tryLockBudget`, which serializes every
   * reservation of the user, so nothing here waits.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {OrganizationCreationRequest} request - The request.
   * @returns {Promise<string | null>} The id of the lease, or `null` when the key is not free.
   */
  reserve(
    key: OrganizationCreationReplayKey,
    request: OrganizationCreationRequest,
  ): Promise<string | null>;

  /**
   * Method bound
   *
   * @description
   * Bounds the transaction of the creation by the lease of `leaseId`, as its reservation committed
   * it, never renewed: its statements and pauses may not run past the lease's end less
   * `KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS`, unless the role's own timeout is shorter. The
   * first statement of the creation's transaction.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the creation holds.
   * @returns {Promise<LeaseDeadline | null>} Where the lease governs the timeouts, or `null` when the
   * lease is no longer the creation's or has no time left before the margin.
   */
  bound(key: OrganizationCreationReplayKey, leaseId: string): Promise<LeaseDeadline | null>;

  /**
   * Method isolate
   *
   * @description
   * Runs the creation itself in a savepoint of the transaction, rolled back when the work throws, so
   * that a refusal of the creation records in the same transaction without any of its writes (an
   * address taken by another organization aborts the statement that found it).
   *
   * @param {() => Promise<TResult>} work - The creation.
   * @returns {Promise<TResult>} What it resolved with.
   */
  isolate<TResult>(work: () => Promise<TResult>): Promise<TResult>;

  /**
   * Method complete
   *
   * @description
   * Turns the reservation of `leaseId` into the record of the final answer, replayed for
   * `KEYED_ORGANIZATION_CREATION_REPLAY_MS` from the end of the lease, which the commit precedes, in
   * the transaction of the creation, as its last statement, and only while the lease still has
   * `KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS` or more to run.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the creation holds.
   * @param {OrganizationCreationRequest} request - The request.
   * @param {KeyedCreationAnswer} answer - The final answer.
   * @returns {Promise<boolean>} `false` when the lease is no longer the creation's, or too close to
   * its end: the creation must then roll back.
   */
  complete(
    key: OrganizationCreationReplayKey,
    leaseId: string,
    request: OrganizationCreationRequest,
    answer: KeyedCreationAnswer,
  ): Promise<boolean>;

  /**
   * Method release
   *
   * @description
   * Deletes the reservation of `leaseId`, so the key can run again at once; nothing when the lease
   * is no longer there.
   *
   * @param {OrganizationCreationReplayKey} key - The scoped key.
   * @param {string} leaseId - The lease the creation held.
   * @returns {Promise<void>} Resolves once deleted.
   */
  release(key: OrganizationCreationReplayKey, leaseId: string): Promise<void>;

  /**
   * Method purgeExpired
   *
   * @description
   * Deletes at most `limit` rows whose time ran out (records past their 24 hours, reservations past
   * their lease), oldest first, skipping the rows another transaction holds. A system statement.
   *
   * @param {number} limit - The most rows to delete.
   * @returns {Promise<number>} How many were deleted.
   */
  purgeExpired(limit: number): Promise<number>;
  // #endregion
}
