/**
 * A fact of billing-service to record in the audit log of its organization: a change of the
 * effective subscription (`subscription.changed.v1`, its `plan`) or a quota crossing its threshold
 * (`quota.threshold-reached.v1`, its `metric` and `thresholdPercent`). Only these values are kept:
 * the limits and the usage of the events are not part of the log.
 */
export type RecordBillingFactInput = {
  /** The id of the event, the key that records it once. */
  readonly eventId: string;

  /** The organization of the event, the one of the tenant transaction of the delivery. */
  readonly organizationId: string;

  /** When billing-service committed the fact, as its event carries it (ISO 8601, never a `Date`). */
  readonly occurredAt: string;
} & (
  | {
      readonly fact: 'subscription.changed';
      readonly plan: string;
      /** The entitlement `version` of the event, kept with the entry outside the log's answer. */
      readonly version: number;
    }
  | {
      readonly fact: 'quota.threshold-reached';
      readonly metric: string;
      readonly thresholdPercent: number;
    }
);
