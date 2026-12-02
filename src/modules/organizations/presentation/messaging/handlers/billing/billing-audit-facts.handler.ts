import { createHash } from 'node:crypto';

import {
  QUOTA_THRESHOLD_REACHED_V1,
  QUOTA_THRESHOLD_REACHED_V2,
  quotaThresholdReachedV1Schema,
  quotaThresholdReachedV2Schema,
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

/**
 * The metrics `quota.threshold-reached.v2` records: the monthly allowances, which v1 cannot carry.
 * Its seats and storage crossings are twins of v1 ones, which the v1 consumer records; a metric
 * this release does not know is acknowledged without an entry.
 */
const MONTHLY_METRICS: ReadonlySet<string> = new Set<string>(['api-calls', 'automation-runs']);

/**
 * The first instant of a UTC calendar month, in the UTC spelling `iso.datetime()` of the contract
 * accepts (any fraction optional, zero when given).
 */
const MONTH_START: RegExp = /^\d{4}-\d{2}-01T00:00:00(?:\.0+)?Z$/u;

/**
 * Whether a crossing of a monthly allowance names the month it measured, as the contract defines
 * `periodStart` for `api-calls` and `automation-runs`: the first instant of a UTC calendar month.
 * Any other metric is not checked. A monthly crossing without it is invalid, a dead letter, never
 * an entry without its month.
 *
 * @param {object} payload - The payload.
 * @returns {boolean} `true` unless a monthly crossing has no valid month.
 */
function namesItsMonth({
  metric,
  periodStart,
}: {
  readonly metric: string;
  readonly periodStart: string | null;
}): boolean {
  return !MONTHLY_METRICS.has(metric) || (periodStart !== null && MONTH_START.test(periodStart));
}

const quotaV2Schemas = {
  [QUOTA_THRESHOLD_REACHED_V2]: quotaThresholdReachedV2Schema
    .refine(fromBilling, {
      path: ['actor'],
      error: 'Expected the Billing system actor.',
    })
    .refine(namesItsMonth, {
      path: ['periodStart'],
      error: 'Expected the first instant of a UTC calendar month for a monthly allowance.',
    }),
};

/** The namespace of the entry keys of `quota.threshold-reached.v2`, fixed once and for all. */
const QUOTA_V2_KEY_NAMESPACE: Buffer = Buffer.from('caf7b5d0654a41838956d43e970e5802', 'hex');

/** The redelivery schedule of the directory consumers: 32 deliveries over about 25 h 43 min. */
const REDELIVERY = {
  delaysMs: [1_000, 5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000],
  maxDeliveries: 32,
} as const;

/**
 * The `source_event_id` of the entry of a `quota.threshold-reached.v2` event: the name-based UUID
 * (version 5, RFC 9562) of its lower-cased id in `QUOTA_V2_KEY_NAMESPACE`, stable across
 * deliveries and spellings.
 *
 * @param {string} eventId - The id of the event.
 * @returns {string} The key of its entry.
 */
function quotaV2EntryKey(eventId: string): string {
  const hash: Buffer = createHash('sha1')
    .update(QUOTA_V2_KEY_NAMESPACE)
    .update(eventId.toLowerCase(), 'utf8')
    .digest();
  hash.writeUInt8((hash.readUInt8(6) & 0x0f) | 0x50, 6);
  hash.writeUInt8((hash.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex: string = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Records the facts of billing-service in the audit log (`asyncapi/billing-service.yaml`): the
 * durable consumers `organization-service__record-subscription-change` on
 * `evt.subscription.changed.v1` and `organization-service__record-quota-threshold` on
 * `evt.quota.threshold-reached.v1`, independent of the seat projection's consumer of the same
 * subject, subscribed while `AUDIT_LOG_BILLING_EVENTS_ENABLED` is on; and
 * `organization-service__record-quota-threshold-v2` on `evt.quota.threshold-reached.v2`, subscribed
 * while `AUDIT_LOG_QUOTA_V2_ENABLED` is on, which records the monthly allowances only. Each starts
 * from what `EVENTS` still holds (`deliverPolicy: 'all'`: the entries keep the instant of the fact)
 * and runs in the tenant transaction of the event's organization, where the deduplicator records
 * the event id with the entry. Each switch waits until cadenway-ops grants its consumers.
 */
export class BillingAuditFactsHandler implements OnApplicationBootstrap {
  // #region Constructor
  /** Receives the consumers, the recording use case and the two rollout switches. */
  public constructor(
    private readonly consumers: EventConsumers,
    private readonly recordBillingFact: RecordBillingFact,
    private readonly enabled: boolean,
    private readonly quotaV2Enabled: boolean,
  ) {}
  // #endregion

  // #region Methods
  /** Subscribes the consumers the deployment enables. */
  public async onApplicationBootstrap(): Promise<void> {
    if (this.enabled) {
      await this.subscribeV1();
    }
    if (this.quotaV2Enabled) {
      await this.subscribeQuotaV2();
    }
  }

  /** Subscribes the consumers of `subscription.changed.v1` and `quota.threshold-reached.v1`. */
  private async subscribeV1(): Promise<void> {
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
          occurredAt,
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
          occurredAt,
          metric,
          thresholdPercent,
        });
      },
    });
  }

  /**
   * Subscribes the consumer of `quota.threshold-reached.v2`: a crossing of a monthly allowance is
   * recorded with its month, keyed by `quotaV2EntryKey`, and one without a valid month is
   * terminated as an invalid payload (`namesItsMonth`); seats, storage and unknown metrics are
   * acknowledged without an entry, so a twin of v1 is never recorded twice and turning the switch
   * off loses nothing v1 records.
   */
  private async subscribeQuotaV2(): Promise<void> {
    await this.consumers.subscribe({
      handler: 'record-quota-threshold-v2',
      schemas: quotaV2Schemas,
      event: QUOTA_THRESHOLD_REACHED_V2,
      deliverPolicy: 'all',
      redelivery: REDELIVERY,
      handle: async ({ id, organizationId, occurredAt, metric, thresholdPercent, periodStart }) => {
        // The schema guarantees the month of a monthly crossing.
        if (!MONTHLY_METRICS.has(metric) || periodStart === null) {
          return;
        }
        await this.recordBillingFact.execute({
          fact: 'quota.threshold-reached',
          eventId: quotaV2EntryKey(id),
          organizationId,
          occurredAt,
          metric,
          thresholdPercent,
          periodStart,
        });
      },
    });
  }
  // #endregion
}
