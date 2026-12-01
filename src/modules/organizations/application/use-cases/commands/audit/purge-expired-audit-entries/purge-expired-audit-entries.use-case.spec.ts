import { describe, expect, it, vi } from 'vitest';

import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';
import {
  AUDIT_PURGE_BATCH,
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

/** A port whose due organizations and deletions the spec chooses, with its mocks. */
function port(organizations: readonly string[], deletions: (organizationId: string) => number) {
  const listDueOrganizations = vi.fn(() => Promise.resolve(organizations));
  const deleteExpiredOf = vi.fn((organizationId: string) =>
    Promise.resolve(deletions(organizationId)),
  );
  const expired: ExpiredAuditEntries = {
    listDueOrganizations,
    deleteExpiredOf,
    forgetDeletedAccounts: () => Promise.resolve(0),
  };
  return { expired, listDueOrganizations, deleteExpiredOf };
}

describe('PurgeExpiredAuditEntries', () => {
  it('deletes the expired entries of each due organization in bounded batches', async () => {
    let atelierBatches = 0;
    const { expired, listDueOrganizations, deleteExpiredOf } = port(
      ['atelier', 'lumen'],
      (organizationId) => {
        if (organizationId === 'lumen') return 3;
        atelierBatches += 1;
        return atelierBatches === 1 ? AUDIT_PURGE_BATCH : 12;
      },
    );

    const deleted = await new PurgeExpiredAuditEntries(expired).execute(
      new AbortController().signal,
    );

    expect(deleted).toBe(AUDIT_PURGE_BATCH + 12 + 3);
    expect(listDueOrganizations).toHaveBeenCalledWith(RULE, AUDIT_PURGE_ORGANIZATIONS);
    expect(deleteExpiredOf.mock.calls).toEqual([
      ['atelier', RULE, AUDIT_PURGE_BATCH],
      ['atelier', RULE, AUDIT_PURGE_BATCH],
      ['lumen', RULE, AUDIT_PURGE_BATCH],
    ]);
  });

  it('stops after its last batch and leaves the backlog to the next run', async () => {
    const { expired, deleteExpiredOf } = port(['atelier', 'lumen'], () => AUDIT_PURGE_BATCH);

    await new PurgeExpiredAuditEntries(expired).execute(new AbortController().signal);

    expect(deleteExpiredOf).toHaveBeenCalledTimes(AUDIT_PURGE_MAX_BATCHES);
  });

  it('starts no transaction once the job is aborted', async () => {
    const { expired, listDueOrganizations, deleteExpiredOf } = port(
      ['atelier'],
      () => AUDIT_PURGE_BATCH,
    );
    const abort = new AbortController();
    abort.abort();

    await expect(new PurgeExpiredAuditEntries(expired).execute(abort.signal)).rejects.toThrow();
    expect(listDueOrganizations).not.toHaveBeenCalled();
    expect(deleteExpiredOf).not.toHaveBeenCalled();
  });
});
