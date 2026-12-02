import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { FactoryProvider } from '@nestjs/common';

import { CLEAR_REMOVED_MEMBER_ACTIVITY_QUEUE } from '../../../../../../config/job-queues.js';
import { ClearRemovedMemberActivity } from '../../../../application/use-cases/commands/members/clear-removed-member-activity/clear-removed-member-activity.use-case.js';
import { SystemRemovedMemberActivityCleaner } from '../../../../infrastructure/persistence/drizzle/repositories/members/system-removed-member-activity-cleaner.repository.js';
import { ClearRemovedMemberActivityHandler } from '../../../../presentation/jobs/handlers/members/clear-removed-member-activity.handler.js';

/** Wires the hourly activity cleanup of the removed memberships, whatever the consumer switch. */
export const clearRemovedMemberActivityHandlerProvider: FactoryProvider<ClearRemovedMemberActivityHandler> =
  {
    provide: ClearRemovedMemberActivityHandler,
    inject: [JobWorkerRegistry, JobScheduler, SystemTransactionRunner],
    useFactory: (
      workers: JobWorkerRegistry,
      scheduler: JobScheduler,
      system: SystemTransactionRunner,
    ): ClearRemovedMemberActivityHandler =>
      new ClearRemovedMemberActivityHandler(
        workers,
        scheduler,
        new ClearRemovedMemberActivity(new SystemRemovedMemberActivityCleaner(system)),
        CLEAR_REMOVED_MEMBER_ACTIVITY_QUEUE,
      ),
  };
