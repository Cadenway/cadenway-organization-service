import {
  QUOTA_THRESHOLD_REACHED_V1,
  quotaThresholdReachedV1Schema,
  SUBSCRIPTION_CHANGED_V1,
  subscriptionChangedV1Schema,
} from '@cadenway/contracts/events/billing-service';
import type { EventConsumers } from '@cadenway/nest-messaging';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { RecordBillingFact } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.use-case.js';

/**
 * Whether a fact comes from the Billing system actor, the only one that publishes these facts;
 * any other one makes the payload invalid, a dead letter.
 *
 * @param {object} payload - The payload.
 * @returns {boolean} `true` for the Billing system actor.
 */
function fromBilling({
  actor,
}: {
  readonly actor: { readonly type: string; readonly id: string | null };
}): boolean {
  return actor.type === 'system' && actor.id === 'billing-service';
}

const subscriptionSchemas = {
  [SUBSCRIPTION_CHANGED_V1]: subscriptionChangedV1Schema.refine(fromBilling, {
    path: ['actor'],
    error: 'Expected the Billing system actor.',
  }),
};

const quotaSchemas = {
  [QUOTA_THRESHOLD_REACHED_V1]: quotaThresholdReachedV1Schema.refine(fromBilling, {
    path: ['actor'],
    error: 'Expected the Billing system actor.',
  }),
};

/** The redelivery schedule of the directory consumers: 32 deliveries over about 25 h 43 min. */
const REDELIVERY = {
  delaysMs: [1_000, 5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000],
  maxDeliveries: 32,
} as const;

/**
 * Records the facts of billing-service in the audit log (`asyncapi/billing-service.yaml`): the
 * durable consumers `organization-service__record-subscription-change` on
 * `evt.subscription.changed.v1` and `organization-service__record-quota-threshold` on
 * `evt.quota.threshold-reached.v1`, independent of the seat projection's consumer of the same
 * subject. Each starts from what `EVENTS` still holds (`deliverPolicy: 'all'`: the entries keep the
 * instant of the fact) and runs in the tenant transaction of the event's organization, where the
 * deduplicator records the event id with the entry. Subscribed only while
 * `AUDIT_LOG_BILLING_EVENTS_ENABLED` is on, once cadenway-ops grants the two consumers.
 */
export class BillingAuditFactsHandler implements OnApplicationBootstrap {
  // #region Constructor
  /** Receives the consumers, the recording use case and the rollout switch. */
  public constructor(
    private readonly consumers: EventConsumers,
    private readonly recordBillingFact: RecordBillingFact,
    private readonly enabled: boolean,
  ) {}
  // #endregion

  // #region Methods
  /** Subscribes both consumers when the deployment enables them. */
  public async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled) return;

    await this.consumers.subscribe({
      handler: 'record-subscription-change',
      schemas: subscriptionSchemas,
      event: SUBSCRIPTION_CHANGED_V1,
      deliverPolicy: 'all',
      redelivery: REDELIVERY,
      handle: async ({ id, organizationId, occurredAt, plan }) => {
        await this.recordBillingFact.execute({
          fact: 'subscription.changed',
          eventId: id,
          organizationId,
          occurredAt: new Date(occurredAt),
          plan,
        });
      },
    });
    await this.consumers.subscribe({
      handler: 'record-quota-threshold',
      schemas: quotaSchemas,
      event: QUOTA_THRESHOLD_REACHED_V1,
      deliverPolicy: 'all',
      redelivery: REDELIVERY,
      handle: async ({ id, organizationId, occurredAt, metric, thresholdPercent }) => {
        await this.recordBillingFact.execute({
          fact: 'quota.threshold-reached',
          eventId: id,
          organizationId,
          occurredAt: new Date(occurredAt),
          metric,
          thresholdPercent,
        });
      },
    });
  }
  // #endregion
}
