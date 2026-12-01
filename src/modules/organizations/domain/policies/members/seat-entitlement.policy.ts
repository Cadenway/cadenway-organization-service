import {
  FREE_ALLOWANCE,
  LEGACY_FREE_ALLOWANCE,
} from '../../value-objects/billing/free-allowance.value-object.js';
import type { FreeAllowance } from '../../value-objects/billing/free-allowance.value-object.js';
import { LEGACY_FREE_SEAT_ENTITLEMENT } from '../../value-objects/billing/seat-entitlement.value-object.js';
import type { SeatEntitlement } from '../../value-objects/billing/seat-entitlement.value-object.js';

/**
 * Whether a Free snapshot carries a Free allowance Billing commits at its version
 * (`asyncapi/billing-service.yaml`, `subscription.changed.v1`): version zero is only the legacy
 * baseline; a committed version carries the current allowance, or the former one Billing committed
 * before it migrated the organization.
 *
 * @param version - The snapshot's entitlement version.
 * @param seatLimit - The snapshot's seat limit.
 * @param storageByteLimit - The storage limit from the same snapshot.
 * @returns `true` for a canonical Free snapshot.
 */
function isCanonicalFree(version: number, seatLimit: number, storageByteLimit: number): boolean {
  const matches = (allowance: FreeAllowance): boolean =>
    seatLimit === allowance.seatLimit && storageByteLimit === allowance.storageByteLimit;
  if (version === LEGACY_FREE_SEAT_ENTITLEMENT.version) return matches(LEGACY_FREE_ALLOWANCE);
  return matches(FREE_ALLOWANCE) || matches(LEGACY_FREE_ALLOWANCE);
}

/**
 * Classifies a verified `subscription.changed.v1` snapshot. Any newer snapshot applies, whether it
 * raises or lowers the seat limit: a Team seat decrease or a return to Free, even if intervening
 * versions were missed. A lower limit removes no member; admission then refuses new seats until
 * the count falls under it (`asyncapi/billing-service.yaml`, seat decreases are enabled once
 * Organization applies a lower Team limit under its seat admission lock). A Free snapshot must
 * carry a canonical Free allowance. An equal version is a replay only if its projected fields
 * match.
 *
 * @param current - The effective locked projection.
 * @param incoming - The verified Billing snapshot.
 * @param storageByteLimit - The storage limit from the same complete Billing snapshot.
 * @returns The admission projection decision.
 */
export function decideSeatEntitlement(
  current: SeatEntitlement,
  incoming: SeatEntitlement,
  storageByteLimit: number,
): 'advance' | 'unchanged' | 'refused' {
  const isFree = incoming.plan === LEGACY_FREE_SEAT_ENTITLEMENT.plan;
  if (
    !Number.isSafeInteger(incoming.version) ||
    !Number.isSafeInteger(incoming.seatLimit) ||
    incoming.version < current.version ||
    (isFree && !isCanonicalFree(incoming.version, incoming.seatLimit, storageByteLimit)) ||
    incoming.plan.length === 0
  ) {
    return 'refused';
  }
  if (incoming.version === current.version) {
    return incoming.seatLimit === current.seatLimit && incoming.plan === current.plan
      ? 'unchanged'
      : 'refused';
  }
  return 'advance';
}
