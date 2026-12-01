import { describe, expect, it, vi } from 'vitest';

import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';
import {
  AUDIT_FORGET_BATCH,
  AUDIT_FORGET_MAX_BATCHES,
  ForgetDeletedAccounts,
} from './forget-deleted-accounts.use-case.js';

/** A port whose forgetting answers `counts` in turn, then 0. */
function port(...counts: readonly number[]) {
  const forgetDeletedAccounts = vi.fn(() =>
    Promise.resolve(counts[forgetDeletedAccounts.mock.calls.length - 1] ?? 0),
  );
  const entries: ExpiredAuditEntries = {
    listDueOrganizations: () => Promise.resolve({ due: [], lastExamined: null, reachedEnd: true }),
    deleteOlderThan: () => Promise.resolve(0),
    purgeCursor: () => Promise.resolve(null),
    savePurgeCursor: () => Promise.resolve(),
    forgetDeletedAccounts,
  };
  return { entries, forgetDeletedAccounts };
}

describe('ForgetDeletedAccounts', () => {
  it('clears names in bounded batches until a batch is not full', async () => {
    const { entries, forgetDeletedAccounts } = port(AUDIT_FORGET_BATCH, 4);

    const changed = await new ForgetDeletedAccounts(entries).execute(new AbortController().signal);

    expect(changed).toBe(AUDIT_FORGET_BATCH + 4);
    expect(forgetDeletedAccounts).toHaveBeenCalledTimes(2);
    expect(forgetDeletedAccounts).toHaveBeenCalledWith(AUDIT_FORGET_BATCH);
  });

  it('stops after its last batch and leaves the rest to the next run', async () => {
    const { entries, forgetDeletedAccounts } = port(
      ...Array.from({ length: 20 }, () => AUDIT_FORGET_BATCH),
    );

    await new ForgetDeletedAccounts(entries).execute(new AbortController().signal);

    expect(forgetDeletedAccounts).toHaveBeenCalledTimes(AUDIT_FORGET_MAX_BATCHES);
  });
});
