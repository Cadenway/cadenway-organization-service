import type { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PurgeOutcome } from '../../../../application/models/audit/purge-outcome.model.js';
import { PurgeExpiredAuditEntriesHandler } from './purge-expired-audit-entries.handler.js';

const NONE: PurgeOutcome['unconfirmed'] = {
  unconfigured: 0,
  refused: 0,
  invalid: 0,
  unavailable: 0,
};

/** A handler whose purge answers `outcome`. */
function handler(outcome: PurgeOutcome): PurgeExpiredAuditEntriesHandler {
  return new PurgeExpiredAuditEntriesHandler(
    {} as JobWorkerRegistry,
    {} as JobScheduler,
    { execute: () => Promise.resolve(outcome) },
    'organization.purge-audit-entries',
  );
}

describe('PurgeExpiredAuditEntriesHandler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('warns once, with counts only, for the organizations a run kept unconfirmed or failed', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await handler({
      deleted: 12,
      failedOrganizations: 1,
      unconfirmed: { ...NONE, refused: 2, unavailable: 1 },
    }).handle({ organizationId: null, signal: new AbortController().signal });

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      {
        unconfirmedOrganizations: 3,
        unconfigured: 0,
        refused: 2,
        invalid: 0,
        unavailable: 1,
        failedOrganizations: 1,
        deleted: 12,
      },
      expect.any(String),
    );
  });

  it('stays quiet for a run that skipped nothing but valid vetoes', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await handler({ deleted: 3, failedOrganizations: 0, unconfirmed: NONE }).handle({
      organizationId: null,
      signal: new AbortController().signal,
    });

    expect(warn).not.toHaveBeenCalled();
  });

  it('refuses a job of an organization', async () => {
    await expect(
      handler({ deleted: 0, failedOrganizations: 0, unconfirmed: NONE }).handle({
        organizationId: 'f1c0a3c2-0000-7000-8000-000000000001',
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('system job');
  });
});
