import type { EventConsumers } from '@cadenway/nest-messaging';
import { describe, expect, it, vi } from 'vitest';

import type { RecordBillingFactInput } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.input.js';
import type { RecordBillingFact } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.use-case.js';
import { BillingAuditFactsHandler } from './billing-audit-facts.handler.js';

/** What the handler subscribed: the consumer name, its event and its callback. */
interface Subscription {
  // #region Properties
  /** The consumer, without the service prefix. */
  readonly handler: string;

  /** The event it consumes. */
  readonly event: string;

  /** The validators of its payload, by event name. */
  readonly schemas: Readonly<
    Record<string, { readonly safeParse: (payload: unknown) => { readonly success: boolean } }>
  >;

  /** Its callback. */
  readonly handle: (payload: Record<string, unknown>) => Promise<void>;
  // #endregion
}

/** The handler with its switches, the subscriptions it made and the facts it recorded. */
async function bootstrap(
  enabled: boolean,
  quotaV2Enabled: boolean,
): Promise<{
  readonly subscriptions: Subscription[];
  readonly recorded: RecordBillingFactInput[];
}> {
  const subscriptions: Subscription[] = [];
  const recorded: RecordBillingFactInput[] = [];
  const consumers = {
    subscribe: vi.fn((options: Subscription) => {
      subscriptions.push(options);
      return Promise.resolve();
    }),
  } as unknown as EventConsumers;
  const recordBillingFact = {
    execute: (input: RecordBillingFactInput) => {
      recorded.push(input);
      return Promise.resolve();
    },
  } as unknown as RecordBillingFact;
  await new BillingAuditFactsHandler(
    consumers,
    recordBillingFact,
    enabled,
    quotaV2Enabled,
  ).onApplicationBootstrap();
  return { subscriptions, recorded };
}

/** The `quota.threshold-reached.v2` crossing of Atelier Nord, of the contract example. */
function crossing(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: '019a7005-6f7a-7b8c-9d0e-1f2a3b4c5d80',
    occurredAt: '2026-12-18T16:42:00Z',
    organizationId: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f',
    actor: { type: 'system', id: 'billing-service' },
    version: 1,
    metric: 'automation-runs',
    thresholdPercent: 80,
    used: 8_000,
    limit: 10_000,
    periodStart: '2026-12-01T00:00:00Z',
    ...overrides,
  };
}

describe('BillingAuditFactsHandler', () => {
  it('subscribes the v2 quota consumer only behind its own switch', async () => {
    const off = await bootstrap(false, false);
    const v1 = await bootstrap(true, false);
    const v2 = await bootstrap(false, true);

    expect(off.subscriptions).toEqual([]);
    expect(v1.subscriptions.map((s) => s.handler)).toEqual([
      'record-subscription-change',
      'record-quota-threshold',
    ]);
    expect(v2.subscriptions.map((s) => [s.handler, s.event])).toEqual([
      ['record-quota-threshold-v2', 'quota.threshold-reached.v2'],
    ]);
  });

  it('records a monthly allowance crossing with its month, keyed by a UUID v5 of the event id', async () => {
    const { subscriptions, recorded } = await bootstrap(false, true);
    const handle = subscriptions[0]?.handle;
    if (handle === undefined) throw new Error('No v2 consumer.');

    await handle(crossing({}));
    await handle(crossing({ id: '019A7005-6F7A-7B8C-9D0E-1F2A3B4C5D80', metric: 'api-calls' }));

    expect(recorded).toEqual([
      {
        fact: 'quota.threshold-reached',
        eventId: 'f5e9d5f0-dc5a-518b-8ba9-bdeb4db28061',
        organizationId: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b2f',
        occurredAt: '2026-12-18T16:42:00Z',
        metric: 'automation-runs',
        thresholdPercent: 80,
        periodStart: '2026-12-01T00:00:00Z',
      },
      expect.objectContaining({
        eventId: 'f5e9d5f0-dc5a-518b-8ba9-bdeb4db28061',
        metric: 'api-calls',
      }) as unknown,
    ]);
  });

  it('refuses a monthly crossing whose period is not the first instant of a UTC month', async () => {
    const { subscriptions } = await bootstrap(false, true);
    const schema = subscriptions[0]?.schemas['quota.threshold-reached.v2'];
    if (schema === undefined) throw new Error('No v2 schema.');
    const valid = (overrides: Record<string, unknown>): boolean =>
      schema.safeParse(crossing(overrides)).success;

    expect(valid({})).toBe(true);
    expect(valid({ metric: 'api-calls', periodStart: '2026-12-01T00:00:00.000Z' })).toBe(true);
    for (const periodStart of [
      null,
      '2026-12-15T00:00:00Z',
      '2026-12-01T00:00:01Z',
      '2026-12-01T00:00:00.001Z',
      '2026-11-30T23:00:00Z',
    ]) {
      expect(valid({ periodStart })).toBe(false);
      expect(valid({ metric: 'api-calls', periodStart })).toBe(false);
    }
    // Seats, storage and metrics this release does not know have no period to check.
    expect(valid({ metric: 'seats', periodStart: null })).toBe(true);
    expect(valid({ metric: 'webhook-deliveries', periodStart: null })).toBe(true);
    // The Billing system actor stays required.
    expect(valid({ actor: { type: 'system', id: 'automation-service' } })).toBe(false);
  });

  it('acknowledges the seats and storage twins of v1 and unknown metrics without an entry', async () => {
    const { subscriptions, recorded } = await bootstrap(false, true);
    const handle = subscriptions[0]?.handle;
    if (handle === undefined) throw new Error('No v2 consumer.');

    await handle(crossing({ metric: 'seats', periodStart: null }));
    await handle(crossing({ metric: 'storage', periodStart: null }));
    await handle(crossing({ metric: 'webhook-deliveries' }));

    expect(recorded).toEqual([]);
  });
});
