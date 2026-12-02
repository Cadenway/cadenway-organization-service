import type { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { describe, expect, it, vi } from 'vitest';

import type { RemovedMemberActivityCleaner } from '../../../../application/ports/outbound/persistence/members/removed-member-activity-cleaner.port.js';
import { ClearRemovedMemberActivity } from '../../../../application/use-cases/commands/members/clear-removed-member-activity/clear-removed-member-activity.use-case.js';
import { ClearRemovedMemberActivityHandler } from './clear-removed-member-activity.handler.js';

const queue = 'organization.clear-removed-member-activity';

function setup() {
  const workers = { work: vi.fn<JobWorkerRegistry['work']>().mockResolvedValue(undefined) };
  const scheduler = {
    schedule: vi.fn<JobScheduler['schedule']>().mockResolvedValue(undefined),
    unschedule: vi.fn<JobScheduler['unschedule']>(),
  };
  const cleaner = { clear: vi.fn<RemovedMemberActivityCleaner['clear']>().mockResolvedValue(2) };
  const handler = new ClearRemovedMemberActivityHandler(
    workers,
    scheduler,
    new ClearRemovedMemberActivity(cleaner),
    queue,
  );
  return { workers, scheduler, cleaner, handler };
}

describe('ClearRemovedMemberActivityHandler', () => {
  it('registers an hourly schedule and a worker on the declared system queue', async () => {
    const { handler, scheduler, workers } = setup();

    await handler.onApplicationBootstrap();

    expect(scheduler.schedule).toHaveBeenCalledWith(queue, '23 * * * *', {
      key: 'hourly',
      timeZone: 'UTC',
    });
    expect(workers.work).toHaveBeenCalledWith(queue, expect.any(Function));
  });

  it('runs the cleanup with the signal of a system job', async () => {
    const { handler, cleaner } = setup();
    const signal: AbortSignal = new AbortController().signal;

    await handler.handle({ organizationId: null, signal });

    expect(cleaner.clear).toHaveBeenCalledExactlyOnceWith(signal);
  });

  it('refuses a job of an organization without running the cleanup', async () => {
    const { handler, cleaner } = setup();

    await expect(
      handler.handle({ organizationId: 'organization-a', signal: new AbortController().signal }),
    ).rejects.toThrow('requires a system job');
    expect(cleaner.clear).not.toHaveBeenCalled();
  });
});
