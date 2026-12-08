import { OrganizationCreationKeyExpiredError } from '../../errors/organizations/organization-creation-key-expired.error.js';
import type { OrganizationCreationKey } from '../../value-objects/organizations/organization-creation-key.value-object.js';

/**
 * Constant KEYED_ORGANIZATION_CREATION_REPLAY_MS
 *
 * @description
 * How long the first final answer of a keyed creation is replayed for its `Idempotency-Key`: 24
 * hours from its commit, never from an earlier instant (`createOrganizationKeyedInternal` in
 * `openapi/internal/organization-service.yaml`). The record counts them from the end of the lease
 * of its reservation, which its commit precedes, so it never ends before them.
 *
 * @type {number}
 */
export const KEYED_ORGANIZATION_CREATION_REPLAY_MS: number = 24 * 60 * 60_000;

/**
 * Constant KEYED_ORGANIZATION_CREATION_LEASE_MS
 *
 * @description
 * How long the reservation of a key holds while its creation runs: 30 seconds from the
 * reservation, never renewed, as for keyed invitation batches. The creation's transaction is
 * bounded to end before it, less `KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS`, and records its
 * answer only within that bound, so a creation that commits did so under its lease, and a crashed
 * or slow one frees the key once the lease ends.
 *
 * @type {number}
 */
export const KEYED_ORGANIZATION_CREATION_LEASE_MS: number = 30_000;

/**
 * Constant KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS
 *
 * @description
 * How long before the end of its lease a keyed creation must record its answer: 5 seconds, left for
 * the commit. A creation that reaches it rolls back as a whole, so a reservation past its lease is
 * abandoned by construction and its place in the budget counts no more.
 *
 * @type {number}
 */
export const KEYED_ORGANIZATION_CREATION_COMMIT_MARGIN_MS: number = 5_000;

/**
 * Constant ORGANIZATION_CREATION_KEY_MAX_AGE_MS
 *
 * @description
 * How old the instant a key carries may be for the key to run a creation: 1 hour before the clock
 * of the service (step 3, "Retry window", of `createOrganizationKeyedInternal`).
 *
 * @type {number}
 */
export const ORGANIZATION_CREATION_KEY_MAX_AGE_MS: number = 60 * 60_000;

/**
 * Constant ORGANIZATION_CREATION_KEY_MAX_LEAD_MS
 *
 * @description
 * How far ahead of the clock of the service the instant a key carries may be for the key to run a
 * creation: 5 minutes, which absorbs the drift between the clocks of the client and of the
 * instances of the service.
 *
 * @type {number}
 */
export const ORGANIZATION_CREATION_KEY_MAX_LEAD_MS: number = 5 * 60_000;

/**
 * Function assertOrganizationCreationKeyWithinWindow
 *
 * @description
 * Refuses a key without a replay record that falls outside the retry window: it runs a creation
 * only when `now - 1 hour <= T <= now + 5 minutes`, `T` being the instant its UUIDv7 carries, both
 * bounds included (`422 idempotency.key-expired`). This bound, not the client's 1-hour deadline,
 * makes sure that a key whose final answer committed at `C` never runs again after its record
 * ends: a creation runs at `now <= T + 1 hour <= C + 1 hour 5 minutes`, well inside the 24 hours
 * the record lives.
 *
 * @param {OrganizationCreationKey} key - The key of the request.
 * @param {Date} now - The clock of the service.
 * @throws {OrganizationCreationKeyExpiredError} When the key is outside the window.
 */
export function assertOrganizationCreationKeyWithinWindow(
  key: OrganizationCreationKey,
  now: Date,
): void {
  const issuedAt: number = key.issuedAt.getTime();
  if (
    issuedAt < now.getTime() - ORGANIZATION_CREATION_KEY_MAX_AGE_MS ||
    issuedAt > now.getTime() + ORGANIZATION_CREATION_KEY_MAX_LEAD_MS
  ) {
    throw new OrganizationCreationKeyExpiredError();
  }
}
