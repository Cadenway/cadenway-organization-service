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

const RULE = {
  standardDays: 90,
  extendedPlan: 'enterprise',
  extendedDays: 730,
  unconfirmedDays: 730,
};

const FREE: BillingEntitlementSnapshot = {
  plan: 'free',
  seatLimit: 5,
  storageByteLimit: 2_000_000_000,
  version: 0,
};

/** A purge whose due organizations, deletions and Billing answers the spec chooses. */
function purge(
  due: readonly DueOrganization[],
  deletions: (organizationId: string) => number,
  billing: (organizationId: string) => BillingEntitlementSnapshot | null = () => null,
  cursor: string | null = null,
) {
  const listDueOrganizations = vi.fn(() => Promise.resolve(due));
  const deleteExpiredOf = vi.fn((organizationId: string) =>
    Promise.resolve(deletions(organizationId)),
  );
  const savePurgeCursor = vi.fn(() => Promise.resolve());
  const recordEntitlement = vi.fn(() => Promise.resolve());
  const find = vi.fn((organizationId: string) => Promise.resolve(billing(organizationId)));
  const expired: ExpiredAuditEntries = {
    listDueOrganizations,
    deleteExpiredOf,
    purgeCursor: () => Promise.resolve(cursor),
    savePurgeCursor,
    forgetDeletedAccounts: () => Promise.resolve(0),
  };
  return {
    useCase: new PurgeExpiredAuditEntries(expired, { find }, recordEntitlement),
    listDueOrganizations,
    deleteExpiredOf,
    savePurgeCursor,
    recordEntitlement,
    find,
  };
}

/** Confirmed organizations of the given ids. */
function confirmed(...ids: readonly string[]): DueOrganization[] {
  return ids.map((organizationId) => ({ organizationId, confirmed: true }));
}

describe('PurgeExpiredAuditEntries', () => {
  it('deletes the expired entries of each due organization, then wraps its cursor around', async () => {
    let atelierBatches = 0;
    const { useCase, listDueOrganizations, deleteExpiredOf, savePurgeCursor } = purge(
      confirmed('atelier', 'lumen'),
      (organizationId) => {
        if (organizationId === 'lumen') return 3;
        atelierBatches += 1;
        return atelierBatches === 1 ? AUDIT_PURGE_BATCH : 12;
      },
      () => null,
      'before',
    );

    const deleted = await useCase.execute(new AbortController().signal);

    expect(deleted).toBe(AUDIT_PURGE_BATCH + 12 + 3);
    expect(listDueOrganizations).toHaveBeenCalledWith(RULE, 'before', AUDIT_PURGE_ORGANIZATIONS);
    expect(deleteExpiredOf.mock.calls).toEqual([
      ['atelier', RULE, AUDIT_PURGE_BATCH],
      ['atelier', RULE, AUDIT_PURGE_BATCH],
      ['lumen', RULE, AUDIT_PURGE_BATCH],
    ]);
    expect(savePurgeCursor).toHaveBeenCalledWith(null);
  });

  it('gives each organization a few batches per visit, so a large one never starves the next', async () => {
    const { useCase, deleteExpiredOf, savePurgeCursor } = purge(
      confirmed('large', 'small'),
      (organizationId) => (organizationId === 'large' ? AUDIT_PURGE_BATCH : 1),
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteExpiredOf.mock.calls.map(([organizationId]) => organizationId)).toEqual([
      ...Array.from({ length: AUDIT_PURGE_BATCHES_PER_ORGANIZATION }, () => 'large'),
      'small',
    ]);
    expect(savePurgeCursor).toHaveBeenCalledWith(null);
  });

  it('stops after its last batch and resumes after the organization it handled last', async () => {
    const ids = Array.from({ length: 20 }, (_, index) => `organization-${String(index + 10)}`);
    const { useCase, deleteExpiredOf, savePurgeCursor } = purge(
      confirmed(...ids),
      () => AUDIT_PURGE_BATCH,
    );

    await useCase.execute(new AbortController().signal);

    expect(deleteExpiredOf).toHaveBeenCalledTimes(AUDIT_PURGE_MAX_BATCHES);
    const handled = AUDIT_PURGE_MAX_BATCHES / AUDIT_PURGE_BATCHES_PER_ORGANIZATION;
    expect(savePurgeCursor).toHaveBeenCalledWith(ids[handled - 1]);
  });

  it('asks Billing for an unconfirmed plan and stores its answer before deleting', async () => {
    const { useCase, find, recordEntitlement, deleteExpiredOf } = purge(
      [
        { organizationId: 'free', confirmed: false },
        { organizationId: 'unavailable', confirmed: false },
        { organizationId: 'known', confirmed: true },
      ],
      () => 0,
      (organizationId) => (organizationId === 'free' ? FREE : null),
    );

    await useCase.execute(new AbortController().signal);

    expect(find.mock.calls).toEqual([['free'], ['unavailable']]);
    expect(recordEntitlement).toHaveBeenCalledExactlyOnceWith('free', FREE);
    // Without an answer, the organization is still purged, at the longest retention.
    expect(deleteExpiredOf).toHaveBeenCalledTimes(3);
  });

  it('starts nothing once the job is aborted', async () => {
    const { useCase, listDueOrganizations, deleteExpiredOf } = purge(confirmed('atelier'), () => 1);
    const abort = new AbortController();
    abort.abort();

    await expect(useCase.execute(abort.signal)).rejects.toThrow();
    expect(listDueOrganizations).not.toHaveBeenCalled();
    expect(deleteExpiredOf).not.toHaveBeenCalled();
  });
});
