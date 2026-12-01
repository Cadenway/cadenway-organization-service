import { describe, expect, it } from 'vitest';

import type { AuditEntryDraft } from '../../../../models/audit/audit-entry-draft.model.js';
import { atelierNord, CAMILLE } from '../../../organizations.scenario.fixture.js';
import { RecordBillingFact } from '../record-billing-fact/record-billing-fact.use-case.js';
import { RecordSubscriptionChange } from './record-subscription-change.use-case.js';
import type { RecordSubscriptionChangeInput } from './record-subscription-change.input.js';

const EVENT_ID = '019a7005-6f7a-7b8c-9d0e-1f2a3b4c5d44';

/** A `subscription.changed.v2` of Atelier Nord, changed by `overrides`. */
function v2(
  organizationId: string,
  overrides: Partial<RecordSubscriptionChangeInput>,
): RecordSubscriptionChangeInput {
  return {
    eventId: EVENT_ID,
    organizationId,
    occurredAt: '2026-11-23T09:12:00Z',
    actor: { type: 'user', id: CAMILLE.id },
    changes: ['seat-decrease-scheduled'],
    plan: 'team',
    seatQuantity: 25,
    entitlementVersion: 3,
    scheduledSeatChange: { requestedQuantity: 20, effectiveAt: '2027-03-01T00:00:00Z' },
    scheduledPlanChange: null,
    ...overrides,
  };
}

/** The action, actor and details of the recorded billing entries. */
function billingEntries(entries: readonly AuditEntryDraft[]): readonly object[] {
  return entries
    .filter(({ action }) => action.startsWith('subscription.'))
    .map(({ action, actor, details, sourceFact }) => ({ action, actor, details, sourceFact }));
}

describe('RecordSubscriptionChange', () => {
  it('records one entry per audited change with the owner as actor, holding the owner name first', async () => {
    const { organizationId, store } = await atelierNord();
    const heldBefore = store.tables.heldNames.length;

    await new RecordSubscriptionChange(store).execute(
      v2(organizationId, {
        changes: ['plan-change-scheduled', 'seat-decrease-cancelled', 'renewed', 'reconciled'],
        scheduledSeatChange: null,
        scheduledPlanChange: { plan: 'free', effectiveAt: '2027-03-01T00:00:00Z' },
      }),
    );

    expect(billingEntries(store.tables.audit)).toEqual([
      {
        action: 'subscription.plan-change-scheduled',
        actor: { type: 'user', id: CAMILLE.id },
        details: { plan: 'free', effectiveAt: '2027-03-01T00:00:00Z' },
        sourceFact: 'plan-change-scheduled',
      },
      {
        action: 'subscription.seat-change-cancelled',
        actor: { type: 'user', id: CAMILLE.id },
        details: {},
        sourceFact: 'seat-decrease-cancelled',
      },
    ]);
    expect(store.tables.heldNames.slice(heldBefore)).toEqual([[CAMILLE.id]]);
    expect(store.tables.subscriptionCutovers.get(organizationId)).toBe(3);
  });

  it('records the seat changes, the scheduled decrease with the requested quantity, and nothing for unknown values', async () => {
    const { organizationId, store } = await atelierNord();
    const record = new RecordSubscriptionChange(store);

    await record.execute(v2(organizationId, {}));
    await record.execute(
      v2(organizationId, {
        eventId: '019a7005-6f7a-7b8c-9d0e-1f2a3b4c5d45',
        actor: { type: 'system', id: 'billing-service' },
        changes: ['renewed', 'seats-decreased', 'seat-decrease-adjusted', 'a-later-value'],
        seatQuantity: 22,
        entitlementVersion: 4,
        scheduledSeatChange: null,
      }),
    );

    expect(billingEntries(store.tables.audit)).toEqual([
      {
        action: 'subscription.seat-change-scheduled',
        actor: { type: 'user', id: CAMILLE.id },
        details: { seatQuantity: 20, effectiveAt: '2027-03-01T00:00:00Z' },
        sourceFact: 'seat-decrease-scheduled',
      },
      {
        action: 'subscription.seats-changed',
        actor: { type: 'system', id: 'billing-service' },
        details: { seatQuantity: 22 },
        sourceFact: 'seats-decreased',
      },
    ]);
    // The first v2 event keeps the cutover point; a later one never moves it.
    expect(store.tables.subscriptionCutovers.get(organizationId)).toBe(3);
  });

  it('skips only the plan change a v1 entry recorded at the same entitlement version and plan', async () => {
    const { organizationId, store } = await atelierNord();
    await new RecordBillingFact(store, true).execute({
      fact: 'subscription.changed',
      eventId: '019a7005-6f7a-7b8c-9d0e-1f2a3b4c5d42',
      organizationId,
      occurredAt: '2026-11-21T14:08:00Z',
      plan: 'team',
      version: 1,
    });
    const record = new RecordSubscriptionChange(store);

    await record.execute(
      v2(organizationId, {
        changes: ['subscribed', 'seats-increased'],
        entitlementVersion: 1,
        scheduledSeatChange: null,
      }),
    );
    await record.execute(
      v2(organizationId, {
        eventId: '019a7005-6f7a-7b8c-9d0e-1f2a3b4c5d46',
        actor: { type: 'system', id: 'billing-service' },
        changes: ['plan-changed'],
        plan: 'free',
        entitlementVersion: 2,
        scheduledSeatChange: null,
      }),
    );

    expect(billingEntries(store.tables.audit)).toEqual([
      {
        action: 'subscription.changed',
        actor: { type: 'system', id: 'billing-service' },
        details: { plan: 'team' },
        sourceFact: undefined,
      },
      {
        action: 'subscription.seats-changed',
        actor: { type: 'user', id: CAMILLE.id },
        details: { seatQuantity: 25 },
        sourceFact: 'seats-increased',
      },
      {
        action: 'subscription.changed',
        actor: { type: 'system', id: 'billing-service' },
        details: { plan: 'free' },
        sourceFact: 'plan-changed',
      },
    ]);
  });

  it('records nothing for an event committed before the log started', async () => {
    const { organizationId, store } = await atelierNord();
    const before = store.tables.audit.length;

    await new RecordSubscriptionChange(store).execute(
      v2(organizationId, { occurredAt: '2025-12-31T23:59:59Z' }),
    );

    expect(store.tables.audit).toHaveLength(before);
    expect(store.tables.subscriptionCutovers.has(organizationId)).toBe(false);
  });
});

describe('RecordBillingFact around the cutover of subscription.changed.v2', () => {
  async function recordV1(
    subscriptionV2Enabled: boolean,
    cutover: number | null,
    version: number,
  ): Promise<readonly AuditEntryDraft[]> {
    const { organizationId, store } = await atelierNord();
    if (cutover !== null) store.tables.subscriptionCutovers.set(organizationId, cutover);
    await new RecordBillingFact(store, subscriptionV2Enabled).execute({
      fact: 'subscription.changed',
      eventId: '019a7005-6f7a-7b8c-9d0e-1f2a3b4c5d42',
      organizationId,
      occurredAt: '2026-11-21T14:08:00Z',
      plan: 'team',
      version,
    });
    return store.tables.audit.filter(({ action }) => action === 'subscription.changed');
  }

  it('records a v1 plan change with its entitlement version before the cutover point', async () => {
    await expect(recordV1(true, null, 4)).resolves.toMatchObject([
      { details: { plan: 'team' }, subscriptionEntitlementVersion: 4 },
    ]);
    await expect(recordV1(true, 5, 4)).resolves.toHaveLength(1);
  });

  it('records no v1 plan change at or above the cutover point while v2 is recorded', async () => {
    await expect(recordV1(true, 5, 5)).resolves.toEqual([]);
    await expect(recordV1(true, 5, 6)).resolves.toEqual([]);
  });

  it('records every v1 plan change while v2 is not recorded', async () => {
    await expect(recordV1(false, 5, 6)).resolves.toHaveLength(1);
  });
});
