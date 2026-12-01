import { describe, expect, it, vi } from 'vitest';

import type { AppliedPlan } from '../../../../models/audit/applied-plan.model.js';
import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';
import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';
import {
  AUDIT_PURGE_BATCH,
  AUDIT_PURGE_BATCHES_PER_ORGANIZATION,
  AUDIT_PURGE_BUDGET_MS,
  AUDIT_PURGE_MAX_BATCHES,
  AUDIT_PURGE_ORGANIZATIONS,
  PurgeExpiredAuditEntries,
} from './purge-expired-audit-entries.use-case.js';

const FREE: AppliedPlan = { plan: 'free', version: 0 };

/** A Billing snapshot of a plan. */
function plan(name: string): BillingEntitlementSnapshot {
  return { plan: name, seatLimit: 5, storageByteLimit: 2_000_000_000, version: 1 };
}

/** A purge whose window, deletions, Billing answers and clock the spec chooses. */
function purge(
  window: PurgeWindow,
  deletions: (organizationId: string, days: number) => number | null,
  billing: (organizationId: string, call: number) => BillingEntitlementSnapshot | null = () =>
    plan('free'),
  clock: { now: () => Date } = { now: () => new Date('2026-12-01T00:17:00Z') },
) {
  const listDueOrganizations = vi.fn(() => Promise.resolve(window));
  const deleteOlderThan = vi.fn<ExpiredAuditEntries['deleteOlderThan']>((organizationId, days) =>
    Promise.resolve(deletions(organizationId, days)),
  );
  const savePurgeCursor = vi.fn(() => Promise.resolve());
  let calls = 0;
  const find = vi.fn((organizationId: string) => {
    calls += 1;
    return Promise.resolve(billing(organizationId, calls));
  });
  const expired: ExpiredAuditEntries = {
    listDueOrganizations,
    deleteOlderThan,
    purgeCursor: () => Promise.resolve('before'),
    savePurgeCursor,
    forgetDeletedAccounts: () => Promise.resolve({ changed: 0, wrapped: true }),
  };
  return {
    useCase: new PurgeExpiredAuditEntries(expired, { find }, clock),
    listDueOrganizations,
    deleteOlderThan,
    savePurgeCursor,
    find,
  };
}

/** A due organization with entries between the two retentions and none past 730 days. */
function due(organizationId: string, applied: AppliedPlan = FREE): DueOrganization {
  return { organizationId, applied, needsPlan: true, pastLongest: false };
}

/** A window of due organizations. */
function window(organizations: readonly DueOrganization[], reachedEnd = true): PurgeWindow {
  return {
    due: organizations,
    lastExamined: organizations.at(-1)?.organizationId ?? null,
    reachedEnd,
  };
}

describe('PurgeExpiredAuditEntries', () => {
  it('shortens to 90 days only for an applied plan other than enterprise that Billing does not veto', async () => {
    const team: AppliedPlan = { plan: 'team', version: 3 };
    const { useCase, find, deleteOlderThan } = purge(
      window([
        due('free'),
        due('applied-enterprise', { plan: 'enterprise', version: 2 }),
        due('vetoed', team),
        due('billing-down', team),
      ]),
      () => 4,
      (organizationId) =>
        organizationId === 'vetoed'
          ? plan('enterprise')
          : organizationId === 'billing-down'
            ? null
            : plan('team'),
    );

    await useCase.execute(new AbortController().signal);

    // An applied enterprise is never shortened, so Billing is not even asked.
    expect(find.mock.calls).toEqual([['free'], ['vetoed'], ['billing-down']]);
    expect(deleteOlderThan.mock.calls).toEqual([['free', 90, AUDIT_PURGE_BATCH, FREE]]);
  });

  it('asks Billing before each batch, and stops when an upgrade answers in between', async () => {
    const { useCase, find, deleteOlderThan } = purge(
      window([due('free')]),
      () => AUDIT_PURGE_BATCH,
      (_organizationId, call) => (call === 1 ? plan('free') : plan('enterprise')),
    );

    await useCase.execute(new AbortController().signal);

    expect(find).toHaveBeenCalledTimes(2);
    expect(deleteOlderThan).toHaveBeenCalledTimes(1);
  });

  it('stops for an organization whose applied plan changed before a batch', async () => {
    const { useCase, deleteOlderThan } = purge(window([due('changed'), due('next')]), (id) =>
      id === 'changed' ? null : 1,
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan.mock.calls.map(([id]) => id)).toEqual(['changed', 'next']);
  });

  it('deletes entries past 730 days without asking Billing, whatever the plan', async () => {
    const { useCase, find, deleteOlderThan } = purge(
      window([
        {
          organizationId: 'old-only',
          applied: { plan: 'enterprise', version: 4 },
          needsPlan: false,
          pastLongest: true,
        },
      ]),
      () => 2,
    );

    expect(await useCase.execute(new AbortController().signal)).toBe(2);
    expect(find).not.toHaveBeenCalled();
    expect(deleteOlderThan).toHaveBeenCalledExactlyOnceWith(
      'old-only',
      730,
      AUDIT_PURGE_BATCH,
      null,
    );
  });

  it('saves the cursor after every organization, then where the window ended', async () => {
    const { useCase, listDueOrganizations, savePurgeCursor } = purge(
      window([due('a'), due('b')], false),
      () => 0,
    );

    await useCase.execute(new AbortController().signal);

    expect(listDueOrganizations).toHaveBeenCalledWith(
      'before',
      { shortestDays: 90, longestDays: 730 },
      AUDIT_PURGE_ORGANIZATIONS,
    );
    expect(savePurgeCursor.mock.calls).toEqual([['a'], ['b'], ['b']]);
  });

  it('wraps the cursor around once the window reached the last organization', async () => {
    const { useCase, savePurgeCursor } = purge(window([due('a')]), () => 0);

    await useCase.execute(new AbortController().signal);

    expect(savePurgeCursor).toHaveBeenLastCalledWith(null);
  });

  it('starts no work past its time budget, keeping the cursor after the last organization done', async () => {
    let now = Date.parse('2026-12-01T00:17:00Z');
    const { useCase, deleteOlderThan, savePurgeCursor } = purge(
      window([due('slow'), due('next')]),
      () => 0,
      () => {
        // A slow Billing spends the whole budget.
        now += AUDIT_PURGE_BUDGET_MS;
        return plan('free');
      },
      { now: () => new Date(now) },
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan.mock.calls.map(([id]) => id)).toEqual(['slow']);
    expect(savePurgeCursor.mock.calls).toEqual([['slow']]);
  });

  it('gives each organization a few batches per visit, so a large one never starves the next', async () => {
    const { useCase, deleteOlderThan } = purge(window([due('large'), due('small')]), (id) =>
      id === 'large' ? AUDIT_PURGE_BATCH : 1,
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan.mock.calls.map(([id]) => id)).toEqual([
      ...Array.from({ length: AUDIT_PURGE_BATCHES_PER_ORGANIZATION }, () => 'large'),
      'small',
    ]);
  });

  it('stops after its last batch, the cursor after the last organization it handled', async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `organization-${String(index + 10)}`);
    const { useCase, deleteOlderThan, savePurgeCursor } = purge(
      window(
        ids.map((id) => due(id)),
        false,
      ),
      () => AUDIT_PURGE_BATCH,
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan).toHaveBeenCalledTimes(AUDIT_PURGE_MAX_BATCHES);
    const handled = AUDIT_PURGE_MAX_BATCHES / AUDIT_PURGE_BATCHES_PER_ORGANIZATION;
    expect(savePurgeCursor).toHaveBeenLastCalledWith(ids[handled - 1]);
  });

  it('starts nothing once the job is aborted', async () => {
    const { useCase, listDueOrganizations, deleteOlderThan } = purge(window([due('a')]), () => 1);
    const abort = new AbortController();
    abort.abort();

    await expect(useCase.execute(abort.signal)).rejects.toThrow();
    expect(listDueOrganizations).not.toHaveBeenCalled();
    expect(deleteOlderThan).not.toHaveBeenCalled();
  });
});
