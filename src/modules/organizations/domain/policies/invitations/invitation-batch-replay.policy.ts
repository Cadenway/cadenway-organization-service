/**
 * Constant INVITATION_BATCH_REPLAY_MS
 *
 * @description
 * How long a committed invitation batch is replayed for its `Idempotency-Key`: 24 hours
 * (`inviteMembers` in `openapi/internal/organization-service.yaml`). Within it, an equivalent
 * batch (`InvitationBatchRequest.equals`) replays and another batch is refused
 * (`InvitationBatchKeyReusedError`); after it, the key runs a fresh batch.
 *
 * @type {number}
 */
export const INVITATION_BATCH_REPLAY_MS: number = 24 * 60 * 60_000;

/**
 * Constant INVITATION_BATCH_LEASE_MS
 *
 * @description
 * How long a reservation of a key holds while its batch runs: 30 seconds from the reservation, a
 * deadline the batch never renews. Its transaction is bounded to end before it, less
 * `INVITATION_BATCH_COMMIT_MARGIN_MS`, and stores its record only within that bound, so a batch
 * that commits did so under its lease, and a crashed or slow one frees the key once it ends.
 *
 * @type {number}
 */
export const INVITATION_BATCH_LEASE_MS: number = 30_000;

/**
 * Constant INVITATION_BATCH_COMMIT_MARGIN_MS
 *
 * @description
 * How long before the end of its lease, as its reservation committed it, a keyed batch must store
 * its record: 5 seconds, left for the commit of the batch's transaction. A batch that reaches it
 * rolls back as a whole, so a reservation past its lease is abandoned by construction, and its
 * place counts no more; only a commit slower than the margin can store a record after its lease.
 *
 * @type {number}
 */
export const INVITATION_BATCH_COMMIT_MARGIN_MS: number = 5_000;

/**
 * Function invitationBatchReplayExpiresAt
 *
 * @description
 * When the replay of a batch committed at `now` ends: from then on, the key runs a fresh batch.
 *
 * @param {Date} now - When the batch commits.
 * @returns {Date} The end of its replay.
 */
export function invitationBatchReplayExpiresAt(now: Date): Date {
  return new Date(now.getTime() + INVITATION_BATCH_REPLAY_MS);
}
