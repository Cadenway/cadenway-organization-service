import { OrganizationKeyedCreationLimitReachedError } from '../../errors/organizations/organization-keyed-creation-limit-reached.error.js';
import type { KeyedOrganizationCreationUsage } from '../../value-objects/organizations/keyed-organization-creation-usage.value-object.js';
import { KEYED_ORGANIZATION_CREATION_LEASE_MS } from './keyed-organization-creation.policy.js';

/**
 * Constant KEYED_ORGANIZATION_CREATION_BUDGET
 *
 * @description
 * The replay record budget of a user: at most 100 keyed creations at once, live records (recorded
 * refusals included) plus running creations (`createOrganizationKeyedInternal`, "Replay record
 * budget", which leaves the number to the service). A person creates a handful of organizations;
 * 100 leaves room for every retry and refusal of normal use while it bounds the records one account
 * keeps, each listing at most 50 invited addresses, and the fresh keys an abusive client may send
 * with a taken address (decision in `MODULE.md`).
 *
 * @type {number}
 */
export const KEYED_ORGANIZATION_CREATION_BUDGET: number = 100;

/**
 * Constant KEYED_ORGANIZATION_CREATION_RUNNING_DELAY_MS
 *
 * @description
 * How far `details.nextAvailableAt` lies when running creations alone fill the budget, so that no
 * expiry of a record can free a place: the lease of a reservation, 30 seconds, by which a running
 * creation has recorded its answer, ended without one or lost its place ("within the lifetime of a
 * running request").
 *
 * @type {number}
 */
export const KEYED_ORGANIZATION_CREATION_RUNNING_DELAY_MS: number =
  KEYED_ORGANIZATION_CREATION_LEASE_MS;

/**
 * Function keyedOrganizationCreationStoredToRead
 *
 * @description
 * How many of the newest records decide the budget once `running` creations are counted: the
 * places the running creations leave, `0` when they fill it. Reading no more keeps the check
 * O(budget) whatever the user holds.
 *
 * @param {number} budget - The replay record budget, `1` or more.
 * @param {number} running - The running creations counted, up to the budget.
 * @returns {number} The records to read, newest first.
 */
export function keyedOrganizationCreationStoredToRead(budget: number, running: number): number {
  return Math.max(0, budget - running);
}

/**
 * Function assertKeyedOrganizationCreationAvailable
 *
 * @description
 * Refuses a keyed creation with a fresh key when its user already holds `budget` keyed creations,
 * records plus running creations (`429 organization.keyed-creation-limit-reached`). Admitting only
 * below the budget, under the lock that serializes the reservations of the user, means the count
 * never goes past it. `nextAvailableAt` is the earliest instant the expiry of records alone brings
 * the count below the budget: the expiry of the (count - budget + 1)-th oldest record, which is the
 * (budget - running)-th newest. When running creations alone fill the budget, it is
 * `KEYED_ORGANIZATION_CREATION_RUNNING_DELAY_MS` after the read.
 *
 * @param {number} budget - The replay record budget, `1` or more.
 * @param {KeyedOrganizationCreationUsage} usage - What the user holds, read up to the budget.
 * @throws {OrganizationKeyedCreationLimitReachedError} When no place is left.
 */
export function assertKeyedOrganizationCreationAvailable(
  budget: number,
  usage: KeyedOrganizationCreationUsage,
): void {
  const needed: number = keyedOrganizationCreationStoredToRead(budget, usage.running);
  if (needed === 0) {
    throw new OrganizationKeyedCreationLimitReachedError(
      new Date(usage.readAt.getTime() + KEYED_ORGANIZATION_CREATION_RUNNING_DELAY_MS),
    );
  }
  const newestFirst: number[] = usage.newestStoredExpiries
    .map((expiry: Date) => expiry.getTime())
    .sort((left: number, right: number) => right - left);
  const boundary: number | undefined = newestFirst[needed - 1];
  if (boundary === undefined) {
    // Fewer records than the places the running creations leave: one is free.
    return;
  }
  throw new OrganizationKeyedCreationLimitReachedError(new Date(boundary));
}
