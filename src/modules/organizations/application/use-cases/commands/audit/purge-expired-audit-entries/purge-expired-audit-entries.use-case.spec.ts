import { describe, expect, it, vi } from 'vitest';

import type { DueOrganization } from '../../../../models/audit/due-organization.model.js';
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

/** A purge whose due organizations, deletions and Billing answers the spec chooses. */
function purge(
  due: readonly DueOrganization[],
  deletions: (organizationId: string, days: number) => number,
  billing: (organizationId: string) => BillingEntitlementSnapshot | null = () => null,
  cursor: string | null = null,
) {
  const listDueOrganizations = vi.fn(() => Promise.resolve(due));
  const deleteOlderThan = vi.fn((organizationId: string, days: number) =>
    Promise.resolve(deletions(organizationId, days)),
  );
  const savePurgeCursor = vi.fn(() => Promise.resolve());
  const find = vi.fn((organizationId: string) => Promise.resolve(billing(organizationId)));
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

/** Organizations of the given ids, all with entries only a plan can let the purge delete. */
function needingPlan(...ids: readonly string[]): DueOrganization[] {
  return ids.map((organizationId) => ({ organizationId, needsPlan: true }));
}

describe('PurgeExpiredAuditEntries', () => {
  it('asks Billing afresh and applies its plan: 90 days, 730 on enterprise or without an answer', async () => {
    const { useCase, find, deleteOlderThan } = purge(
      needingPlan('free', 'enterprise', 'down', 'future'),
      () => 0,
      (organizationId) =>
        ({
          free: plan('free'),
          enterprise: plan('enterprise'),
          future: plan('team'),
        })[organizationId] ?? null,
    );

    await useCase.execute(new AbortController().signal);

    expect(find.mock.calls).toEqual([['free'], ['enterprise'], ['down'], ['future']]);
    expect(deleteOlderThan.mock.calls).toEqual([
      ['free', 90, AUDIT_PURGE_BATCH],
      ['enterprise', 730, AUDIT_PURGE_BATCH],
      ['down', 730, AUDIT_PURGE_BATCH],
      ['future', 90, AUDIT_PURGE_BATCH],
    ]);
  });

  it('deletes entries past 730 days without asking Billing', async () => {
    const { useCase, find, deleteOlderThan } = purge(
      [{ organizationId: 'old-only', needsPlan: false }],
      () => 2,
    );

    expect(await useCase.execute(new AbortController().signal)).toBe(2);
    expect(find).not.toHaveBeenCalled();
    expect(deleteOlderThan).toHaveBeenCalledExactlyOnceWith('old-only', 730, AUDIT_PURGE_BATCH);
  });

  it('starts after the cursor and wraps it around once every organization is handled', async () => {
    let atelierBatches = 0;
    const { useCase, listDueOrganizations, deleteOlderThan, savePurgeCursor } = purge(
      needingPlan('atelier', 'lumen'),
      (organizationId) => {
        if (organizationId === 'lumen') return 3;
        atelierBatches += 1;
        return atelierBatches === 1 ? AUDIT_PURGE_BATCH : 12;
      },
      () => plan('free'),
      'before',
    );

    expect(await useCase.execute(new AbortController().signal)).toBe(AUDIT_PURGE_BATCH + 12 + 3);
    expect(listDueOrganizations).toHaveBeenCalledWith(
      'before',
      { shortestDays: 90, longestDays: 730 },
      AUDIT_PURGE_ORGANIZATIONS,
    );
    expect(deleteOlderThan).toHaveBeenCalledTimes(3);
    expect(savePurgeCursor).toHaveBeenCalledWith(null);
  });

  it('gives each organization a few batches per visit, so a large one never starves the next', async () => {
    const { useCase, deleteOlderThan } = purge(
      needingPlan('large', 'small'),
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
      needingPlan(...ids),
      () => AUDIT_PURGE_BATCH,
      () => plan('free'),
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteOlderThan).toHaveBeenCalledTimes(AUDIT_PURGE_MAX_BATCHES);
    const handled = AUDIT_PURGE_MAX_BATCHES / AUDIT_PURGE_BATCHES_PER_ORGANIZATION;
    expect(savePurgeCursor).toHaveBeenCalledWith(ids[handled - 1]);
  });

  it('starts nothing once the job is aborted', async () => {
    const { useCase, listDueOrganizations, deleteOlderThan } = purge(
      needingPlan('atelier'),
      () => 1,
    );
    const abort = new AbortController();
    abort.abort();

    await expect(useCase.execute(abort.signal)).rejects.toThrow();
    expect(listDueOrganizations).not.toHaveBeenCalled();
    expect(deleteOlderThan).not.toHaveBeenCalled();
  });
});
