import type { AuditAction } from '../../value-objects/audit/audit-action.value-object.js';

/**
 * The audit action of each audited value of `changes` of `subscription.changed.v2`
 * (`asyncapi/billing-service.yaml`, `subscriptionChangedV2`). `seat-decrease-adjusted`, `renewed`,
 * `status-changed`, `price-changed`, `reconciled` and the values this release does not know record
 * nothing.
 */
const AUDITED_CHANGES: Readonly<Record<string, AuditAction>> = {
  subscribed: 'subscription.changed',
  'plan-changed': 'subscription.changed',
  'seats-increased': 'subscription.seats-changed',
  'seats-decreased': 'subscription.seats-changed',
  'seat-decrease-scheduled': 'subscription.seat-change-scheduled',
  'seat-decrease-cancelled': 'subscription.seat-change-cancelled',
  'plan-change-scheduled': 'subscription.plan-change-scheduled',
  'plan-change-cancelled': 'subscription.plan-change-cancelled',
};

/** One audited value of `changes` and the action that records it. */
export interface AuditedSubscriptionChange {
  // #region Properties
  /** The value of `changes`, which keys the entry with the event id. */
  readonly change: string;

  /** The action of its entry. */
  readonly action: AuditAction;
  // #endregion
}

/**
 * The audited values of a `subscription.changed.v2` event, one entry each, in the order given,
 * each value once even if a producer repeated it.
 *
 * @param changes - The `changes` of the event.
 * @returns The values to record with their actions.
 */
export function auditedSubscriptionChanges(
  changes: readonly string[],
): readonly AuditedSubscriptionChange[] {
  return [...new Set(changes)].flatMap((change: string): AuditedSubscriptionChange[] => {
    const action: AuditAction | undefined = Object.hasOwn(AUDITED_CHANGES, change)
      ? AUDITED_CHANGES[change]
      : undefined;
    return action === undefined ? [] : [{ change, action }];
  });
}

/**
 * Whether a `subscription.changed.v1` event still records its `subscription.changed` entry once
 * the organization moved to `subscription.changed.v2`: always before its cutover point (no v2
 * event handled yet), and after it only for a v1 version lower than that point, a delayed delivery
 * that v2 never covers (`asyncapi/billing-service.yaml`, `subscriptionChangedV2`, the per-organization
 * cutover).
 *
 * @param cutover - The entitlement version of the first v2 event handled for the organization, or
 *   `null` before any.
 * @param version - The `version` of the v1 event.
 * @returns `true` when the v1 event records its entry.
 */
export function recordsSubscriptionChangeFromV1(cutover: number | null, version: number): boolean {
  return cutover === null || version < cutover;
}
