import { describe, expect, it, vi } from 'vitest';

import type { ErasureStep } from '../../../../models/audit/erasure-step.model.js';
import type { ExpiredAuditEntries } from '../../../../ports/outbound/persistence/audit/expired-audit-entries.port.js';
import {
  AUDIT_FORGET_BATCH,
  AUDIT_FORGET_MAX_BATCHES,
  ForgetDeletedAccounts,
} from './forget-deleted-accounts.use-case.js';

/** A port whose erasure answers `steps` in turn, then a wrapped empty step. */
function port(...steps: readonly ErasureStep[]) {
  const forgetDeletedAccounts = vi.fn(() =>
    Promise.resolve(
      steps[forgetDeletedAccounts.mock.calls.length - 1] ?? { changed: 0, wrapped: true },
    ),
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
  it('walks the directory window by window until the windows reach its end', async () => {
    const { entries, forgetDeletedAccounts } = port(
      { changed: AUDIT_FORGET_BATCH, wrapped: false },
      { changed: 0, wrapped: false },
      { changed: 4, wrapped: true },
    );

    const changed = await new ForgetDeletedAccounts(entries).execute(new AbortController().signal);

    expect(changed).toBe(AUDIT_FORGET_BATCH + 4);
    expect(forgetDeletedAccounts).toHaveBeenCalledTimes(3);
    expect(forgetDeletedAccounts).toHaveBeenCalledWith(AUDIT_FORGET_BATCH);
  });

  it('stops after its last transaction and leaves the rest to the next run', async () => {
    const { entries, forgetDeletedAccounts } = port(
      ...Array.from({ length: 40 }, (): ErasureStep => ({ changed: 0, wrapped: false })),
    );

    await new ForgetDeletedAccounts(entries).execute(new AbortController().signal);

    expect(forgetDeletedAccounts).toHaveBeenCalledTimes(AUDIT_FORGET_MAX_BATCHES);
  });
});
