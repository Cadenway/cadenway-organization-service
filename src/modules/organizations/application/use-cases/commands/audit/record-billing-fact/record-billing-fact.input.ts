/**
 * A fact of billing-service to record in the audit log of its organization: a change of the
 * effective subscription (`subscription.changed.v1`, its `plan`) or a quota crossing its threshold
 * (`quota.threshold-reached.v1` for seats and storage, `quota.threshold-reached.v2` for the monthly
 * allowances: its `metric`, `thresholdPercent` and, for a monthly allowance, `periodStart`). Only
 * these values are kept: the limits and the usage of the events are not part of the log.
 */
export type RecordBillingFactInput = {
  /**
   * The key that records the fact once in its organization (`source_event_id`): the id of the
   * event, or a name-based UUID derived from it when the consumer says so.
   */
  readonly eventId: string;

  /** The organization of the event, the one of the tenant transaction of the delivery. */
  readonly organizationId: string;

  /** When billing-service committed the fact, as its event carries it (ISO 8601, never a `Date`). */
  readonly occurredAt: string;
} & (
  | { readonly fact: 'subscription.changed'; readonly plan: string }
  | {
      readonly fact: 'quota.threshold-reached';
      readonly metric: string;
      readonly thresholdPercent: number;

      /**
       * The first instant of the UTC calendar month a monthly allowance measured (ISO 8601, as the
       * event carries it); absent for seats and storage, which have no period.
       */
      readonly periodStart?: string;
    }
);
