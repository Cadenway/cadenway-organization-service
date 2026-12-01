import { describe, expect, it, vi } from 'vitest';

import type { AuditRetentionRule } from '../../../../models/audit/audit-retention-rule.model.js';
import {
  AUDIT_PURGE_BATCH,
  AUDIT_PURGE_MAX_BATCHES,
  PurgeExpiredAuditEntries,
} from './purge-expired-audit-entries.use-case.js';

describe('PurgeExpiredAuditEntries', () => {
  it('deletes in bounded batches with the retention of the plans until a batch is not full', async () => {
    const deleteBatch = vi
      .fn<(rule: AuditRetentionRule, limit: number) => Promise<number>>()
      .mockResolvedValueOnce(AUDIT_PURGE_BATCH)
      .mockResolvedValueOnce(12);

    const deleted = await new PurgeExpiredAuditEntries({ deleteBatch }).execute(
      new AbortController().signal,
    );

    expect(deleted).toBe(AUDIT_PURGE_BATCH + 12);
    expect(deleteBatch).toHaveBeenCalledTimes(2);
    expect(deleteBatch).toHaveBeenCalledWith(
      { standardDays: 90, extendedPlan: 'enterprise', extendedDays: 730 },
      AUDIT_PURGE_BATCH,
    );
  });

  it('stops after its last batch and leaves the backlog to the next run', async () => {
    const deleteBatch = vi.fn(() => Promise.resolve(AUDIT_PURGE_BATCH));

    await new PurgeExpiredAuditEntries({ deleteBatch }).execute(new AbortController().signal);

    expect(deleteBatch).toHaveBeenCalledTimes(AUDIT_PURGE_MAX_BATCHES);
  });

  it('starts no batch once the job is aborted', async () => {
    const deleteBatch = vi.fn(() => Promise.resolve(AUDIT_PURGE_BATCH));
    const abort = new AbortController();
    abort.abort();

    await expect(
      new PurgeExpiredAuditEntries({ deleteBatch }).execute(abort.signal),
    ).rejects.toThrow();
    expect(deleteBatch).not.toHaveBeenCalled();
  });
});
