import {
  SUBSCRIPTION_CHANGED_V1,
  SUBSCRIPTION_CHANGED_V2,
  subscriptionChangedV1Schema,
  subscriptionChangedV2Schema,
} from '@cadenway/contracts/events/billing-service';
import type {
  SubscriptionChangedV1,
  SubscriptionChangedV2,
} from '@cadenway/contracts/events/billing-service';
import type { AuditEntryPage } from '@cadenway/contracts/types/internal/organization-service';
import { ListAuditLogInternalResponse } from '@cadenway/contracts/validators/internal/organization-service';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { newId, ServiceStack } from './support/service-stack.js';

// `subscription.changed.v2` in the audit log end to end, on real PostgreSQL and NATS
// (`asyncapi/billing-service.yaml`, `subscriptionChangedV2`): one entry per audited fact with the
// owner as actor, each recorded once, and the per-organization cutover from the plan entries of
// `subscription.changed.v1`. Camille Martin owns Atelier Nord.

const camille = {
  id: '019a5f3c-8d2e-7c4a-9b1f-3e5d7a9c1b30',
  name: 'Camille Martin',
  email: 'camille.martin@ateliernord.fr',
};

describe('audit log of subscription.changed.v2', () => {
  const atelierNord = newId();
  let stack: ServiceStack;
  let app: NestExpressApplication;
  let base = 0;
  let clock = 0;
  let deliveredV1 = 0;
  let deliveredV2 = 0;

  /** A distinct instant after the start of the log, one second after the previous one. */
  function nextInstant(): string {
    clock += 1_000;
    return new Date(base + clock).toISOString();
  }

  function v1(version: number, plan: string, organizationId = atelierNord): SubscriptionChangedV1 {
    return subscriptionChangedV1Schema.parse({
      id: newId(),
      occurredAt: nextInstant(),
      organizationId,
      actor: { type: 'system', id: 'billing-service' },
      version,
      plan,
      seatLimit: plan === 'free' ? 10 : 25,
      storageByteLimit: plan === 'free' ? 5_000_000_000 : 100_000_000_000,
    });
  }

  function v2(overrides: Partial<SubscriptionChangedV2>): SubscriptionChangedV2 {
    return subscriptionChangedV2Schema.parse({
      id: newId(),
      occurredAt: nextInstant(),
      organizationId: atelierNord,
      actor: { type: 'user', id: camille.id },
      version: 8,
      changes: ['seat-decrease-scheduled'],
      plan: 'team',
      status: 'active',
      price: { interval: 'year', unitAmountMinorUnits: 6000, currency: 'EUR' },
      billingPeriod: { start: '2026-03-01T00:00:00Z', end: '2027-03-01T00:00:00Z' },
      seatQuantity: 25,
      seatLimit: 25,
      storageByteLimit: 100_000_000_000,
      entitlementVersion: 3,
      scheduledSeatChange: {
        requestedQuantity: 20,
        quantity: 20,
        effectiveAt: '2027-03-01T00:00:00Z',
      },
      scheduledPlanChange: null,
      ...overrides,
    });
  }

  async function drained(handler: string, delivered: number): Promise<void> {
    await vi.waitFor(
      () => {
        const state = stack.consumer(`organization-service__${handler}`);
        expect(state.num_pending).toBe(0);
        expect(state.num_ack_pending).toBe(0);
        expect(state.delivered.consumer_seq).toBeGreaterThanOrEqual(delivered);
      },
      { timeout: 20_000, interval: 500 },
    );
  }

  async function publishV1(...events: SubscriptionChangedV1[]): Promise<void> {
    for (const event of events) stack.publish(SUBSCRIPTION_CHANGED_V1, event);
    deliveredV1 += events.length;
    await drained('record-subscription-change', deliveredV1);
  }

  async function publishV2(...events: SubscriptionChangedV2[]): Promise<void> {
    for (const event of events) stack.publish(SUBSCRIPTION_CHANGED_V2, event, newId());
    deliveredV2 += events.length;
    await drained('record-subscription-change-v2', deliveredV2);
  }

  /** The billing entries of an organization, oldest first, as its owner reads them. */
  async function billingEntries(organizationId = atelierNord): Promise<readonly object[]> {
    const response = await request(app.getHttpServer())
      .get('/internal/v1/audit-log')
      .query({ category: 'billing', limit: 100 })
      .set('Authorization', await stack.bearer(camille.id, organizationId));
    expect(response.status).toBe(200);
    expect(ListAuditLogInternalResponse.parse(response.body)).toEqual(response.body);
    return (response.body as AuditEntryPage).items
      .map(({ action, actor, details }) => ({ action, actor: actor.name ?? actor.id, details }))
      .reverse();
  }

  beforeAll(async () => {
    stack = await ServiceStack.start('subscription-audit-v2');
    // Every fact after the start of the log, which the migration of the stack just wrote.
    base = Date.now() + 1_000;
    await stack.system(
      `insert into directory_users (user_id, name, name_key, email, email_verified)
       values ($1, $2, lower($2), $3, true)`,
      [camille.id, camille.name, camille.email],
    );
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, 'Atelier Nord', 'atelier nord', 'atelier-nord', 'fr', '6-20', 'other', $2)`,
      [atelierNord, camille.id],
    );
    await stack.system(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, 'owner', now())`,
      [atelierNord, camille.id],
    );
    vi.stubEnv('AUDIT_LOG_BILLING_EVENTS_ENABLED', 'true');
    vi.stubEnv('AUDIT_LOG_SUBSCRIPTION_V2_ENABLED', 'true');
    app = await stack.startApplication();
  });

  afterAll(async () => {
    await stack.stop();
  });

  it('records each audited fact of a v2 event once, with the owner named from the directory', async () => {
    expect(
      stack.consumer('organization-service__record-subscription-change-v2').config,
    ).toMatchObject({
      filter_subject: 'evt.subscription.changed.v2',
      deliver_policy: 'all',
      max_deliver: 32,
    });
    // Before any v2 event, v1 records the plan changes as before.
    await publishV1(v1(1, 'team'));

    const scheduled = v2({
      entitlementVersion: 3,
      changes: ['plan-change-scheduled', 'seat-decrease-cancelled', 'renewed'],
      scheduledSeatChange: null,
      scheduledPlanChange: { plan: 'free', effectiveAt: '2027-03-01T00:00:00Z' },
    });
    // The same event twice, under two message ids: each fact is recorded once.
    await publishV2(scheduled, scheduled);

    expect(await billingEntries()).toEqual([
      { action: 'subscription.changed', actor: 'billing-service', details: { plan: 'team' } },
      {
        action: 'subscription.plan-change-scheduled',
        actor: 'Camille Martin',
        details: { plan: 'free', effectiveAt: '2027-03-01T00:00:00Z' },
      },
      { action: 'subscription.seat-change-cancelled', actor: 'Camille Martin', details: {} },
    ]);
    const cutover = await stack.system<{ entitlement_version: number }>(
      'select entitlement_version::int from subscription_audit_cutovers where organization_id = $1',
      [atelierNord],
    );
    expect(cutover).toEqual([{ entitlement_version: 3 }]);
  });

  it('records a delayed v1 plan change below the cutover point and none at or above it', async () => {
    const before = (await billingEntries()).length;
    await publishV1(v1(2, 'enterprise'), v1(3, 'team'), v1(4, 'free'));

    expect((await billingEntries()).slice(before)).toEqual([
      { action: 'subscription.changed', actor: 'billing-service', details: { plan: 'enterprise' } },
    ]);
  });

  it('skips the v2 plan change that v1 recorded at the same entitlement version and plan', async () => {
    const before = (await billingEntries()).length;
    // Version 2 was recorded from v1 with `enterprise`; version 1 with `team`.
    await publishV2(
      v2({
        actor: { type: 'system', id: 'billing-service' },
        changes: ['plan-changed', 'seats-decreased'],
        plan: 'enterprise',
        seatQuantity: 22,
        entitlementVersion: 2,
        scheduledSeatChange: null,
      }),
      v2({
        changes: ['subscribed'],
        plan: 'team',
        entitlementVersion: 4,
        scheduledSeatChange: null,
      }),
    );

    expect((await billingEntries()).slice(before)).toEqual([
      {
        action: 'subscription.seats-changed',
        actor: 'billing-service',
        details: { seatQuantity: 22 },
      },
      { action: 'subscription.changed', actor: 'Camille Martin', details: { plan: 'team' } },
    ]);
  });

  it('records each plan change once whichever version comes first, and never repeats one recorded before the upgrade', async () => {
    const lumen = newId();
    await stack.system(
      `insert into organizations
        (id, name, name_key, slug, default_language, team_size, primary_use, owner_user_id)
       values ($1, 'Coopérative Lumen', 'cooperative lumen', 'cooperative-lumen', 'fr', '1-5', 'other', $2)`,
      [lumen, camille.id],
    );
    await stack.system(
      `insert into members (id, organization_id, user_id, role, joined_at)
       values (uuidv7(), $1, $2, 'owner', now())`,
      [lumen, camille.id],
    );
    // A plan change an earlier release recorded from v1, without its entitlement version.
    const upgradedAt = nextInstant();
    await stack.system(
      `insert into audit_entries
        (organization_id, occurred_at, category, action, actor_type, actor_id, details, source_event_id)
       values ($1, $2, 'billing', 'subscription.changed', 'system', 'billing-service',
               '{"plan": "team"}', $3)`,
      [lumen, upgradedAt, newId()],
    );
    const planChange = (
      entitlementVersion: number,
      plan: string,
      occurredAt: string = nextInstant(),
    ): SubscriptionChangedV2 =>
      v2({
        organizationId: lumen,
        occurredAt,
        actor: { type: 'system', id: 'billing-service' },
        changes: ['plan-changed'],
        plan,
        entitlementVersion,
        scheduledSeatChange: null,
      });

    // The cutover point is 5; v2 then brings version 3 before its v1 event, then the replay of the
    // change recorded before the upgrade.
    await publishV2(planChange(5, 'enterprise'));
    await publishV2(planChange(3, 'free'));
    await publishV1(v1(3, 'free', lumen));
    await publishV2(planChange(1, 'team', new Date(Date.parse(upgradedAt) + 500).toISOString()));

    expect(
      (await billingEntries(lumen)).map((entry) => (entry as { details: object }).details),
    ).toEqual([{ plan: 'team' }, { plan: 'enterprise' }, { plan: 'free' }]);
  });

  it('dead-letters a v2 event whose actor is neither the owner nor Billing, recording nothing', async () => {
    const before = (await billingEntries()).length;
    const event = v2({ actor: { type: 'system', id: 'storage-service' } });
    await publishV2(event);

    expect(await billingEntries()).toHaveLength(before);
    const processed = await stack.system<{ event_id: string }>(
      'select event_id from processed_events where event_id = $1',
      [event.id],
    );
    expect(processed).toEqual([]);
  });
});
