import { describe, expect, it, vi } from 'vitest';

import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
import type { PurgeWindow } from '../../../../models/audit/purge-window.model.js';
import type { BillingEntitlementSnapshot } from '../../../../models/billing/billing-entitlement-snapshot.model.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';
import {
  AUDIT_PURGE_BATCH,
  AUDIT_PURGE_BATCHES_PER_ORGANIZATION,
  AUDIT_PURGE_MAX_BATCHES,
  AUDIT_PURGE_ORGANIZATIONS,
  PurgeExpiredAuditEntries,
} from './purge-expired-audit-entries.use-case.js';

/** A Billing snapshot of a plan. */
function plan(name: string): BillingEntitlementSnapshot {
  return { plan: name, seatLimit: 5, storageByteLimit: 2_000_000_000, version: 1 };
}

/** A purge whose window, deletions and Billing answers the spec chooses. */
function purge(
  window: PurgeWindow,
  deletions: (organizationId: string, days: number) => number,
  billing: (organizationId: string, call: number) => BillingEntitlementSnapshot | null = () => null,
  cursor: string | null = null,
) {
  const listDueOrganizations = vi.fn(() => Promise.resolve(window));
  const deleteOlderThan = vi.fn((organizationId: string, days: number) =>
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
    purgeCursor: () => Promise.resolve(cursor),
    savePurgeCursor,
    forgetDeletedAccounts: () => Promise.resolve(0),
  };
  return {
    useCase: new PurgeExpiredAuditEntries(expired, { find }),
    listDueOrganizations,
    deleteOlderThan,
    savePurgeCursor,
    find,
  };
}

/** A window of organizations with entries between the two retentions, and none past 730 days. */
function window(ids: readonly string[], reachedEnd: boolean = true): PurgeWindow {
  return {
    due: ids.map((organizationId): DueOrganization => ({
      organizationId,
      needsPlan: true,
      pastLongest: false,
    })),
    lastExamined: ids.at(-1) ?? null,
    reachedEnd,
  };
}

describe('PurgeExpiredAuditEntries', () => {
  it('asks Billing before each 90-day batch and stops on enterprise or without an answer', async () => {
    const { useCase, find, deleteOlderThan } = purge(
      window(['free', 'enterprise', 'down']),
      (organizationId) => (organizationId === 'free' ? AUDIT_PURGE_BATCH : 0),
      (organizationId, call) =>
        organizationId === 'free'
          ? call === 1
            ? plan('free')
            : plan('enterprise')
          : organizationId === 'enterprise'
            ? plan('enterprise')
            : null,
    );

    await useCase.execute(new AbortController().signal);

    // Free allowed one batch; the upgrade answered before the second stopped it.
    expect(find.mock.calls).toEqual([['free'], ['free'], ['enterprise'], ['down']]);
    expect(deleteOlderThan.mock.calls).toEqual([['free', 90, AUDIT_PURGE_BATCH]]);
  });

  it('deletes entries past 730 days without asking Billing', async () => {
    const { useCase, find, deleteOlderThan } = purge(
      {
        due: [{ organizationId: 'old-only', needsPlan: false, pastLongest: true }],
        lastExamined: 'old-only',
        reachedEnd: true,
      },
      () => 2,
    );

    expect(await useCase.execute(new AbortController().signal)).toBe(2);
    expect(find).not.toHaveBeenCalled();
    expect(deleteOlderThan).toHaveBeenCalledExactlyOnceWith('old-only', 730, AUDIT_PURGE_BATCH);
  });

  it('examines a bounded window after the cursor and continues after it next run', async () => {
    const { useCase, listDueOrganizations, savePurgeCursor } = purge(
      { due: [], lastExamined: 'examined-last', reachedEnd: false },
      () => 0,
      () => plan('free'),
      'before',
    );

    await useCase.execute(new AbortController().signal);

    expect(listDueOrganizations).toHaveBeenCalledWith(
      'before',
      { shortestDays: 90, longestDays: 730 },
      AUDIT_PURGE_ORGANIZATIONS,
    );
    expect(AUDIT_PURGE_ORGANIZATIONS).toBe(500);
    expect(savePurgeCursor).toHaveBeenCalledWith('examined-last');
  });

  it('wraps the cursor around once the window reached the last organization', async () => {
    const { useCase, savePurgeCursor } = purge(
      window(['atelier']),
      () => 3,
      () => plan('free'),
    );

    expect(await useCase.execute(new AbortController().signal)).toBe(3);
    expect(savePurgeCursor).toHaveBeenCalledWith(null);
  });

  it('gives each organization a few batches per visit, so a large one never starves the next', async () => {
    const { useCase, deleteOlderThan } = purge(
      window(['large', 'small']),
      (organizationId) => (organizationId === 'large' ? AUDIT_PURGE_BATCH : 1),
      () => plan('free'),
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan.mock.calls.map(([organizationId]) => organizationId)).toEqual([
      ...Array.from({ length: AUDIT_PURGE_BATCHES_PER_ORGANIZATION }, () => 'large'),
      'small',
    ]);
  });

  it('stops after its last batch and resumes after the organization it handled last', async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `organization-${String(index + 10)}`);
    const { useCase, deleteOlderThan, savePurgeCursor } = purge(
      window(ids, false),
      () => AUDIT_PURGE_BATCH,
      () => plan('free'),
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan).toHaveBeenCalledTimes(AUDIT_PURGE_MAX_BATCHES);
    const handled = AUDIT_PURGE_MAX_BATCHES / AUDIT_PURGE_BATCHES_PER_ORGANIZATION;
    expect(savePurgeCursor).toHaveBeenCalledWith(ids[handled - 1]);
  });

  it('starts nothing once the job is aborted', async () => {
    const { useCase, listDueOrganizations, deleteOlderThan } = purge(window(['atelier']), () => 1);
    const abort = new AbortController();
    abort.abort();

    await expect(useCase.execute(abort.signal)).rejects.toThrow();
    expect(listDueOrganizations).not.toHaveBeenCalled();
    expect(deleteOlderThan).not.toHaveBeenCalled();
  });
});
