import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { ClearRemovedMemberActivity } from '../../../../application/use-cases/commands/members/clear-removed-member-activity/clear-removed-member-activity.use-case.js';

/**
 * Class ClearRemovedMemberActivityHandler
 *
 * @description
 * Schedules the system job `organization.clear-removed-member-activity` every hour in UTC,
 * whatever `ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED` says, and runs `ClearRemovedMemberActivity`
 * for each of its jobs. A failed run is retried by its queue with the defaults of `@cadenway/nest-jobs`; an
 * exhausted one goes to the dead-letter queue, where an operator checks its error and fixes the
 * cause: the next tick clears what is left.
 */
export class ClearRemovedMemberActivityHandler implements OnApplicationBootstrap {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the job runtime and the use case.
   *
   * @param {JobWorkerRegistry} workers - The workers of the job runtime.
   * @param {JobScheduler} scheduler - The schedules of the job runtime.
   * @param {ClearRemovedMemberActivity} clear - The use case.
   * @param {string} queue - The queue of the job.
   * @constructor
   */
  public constructor(
    private readonly workers: JobWorkerRegistry,
    private readonly scheduler: JobScheduler,
    private readonly clear: ClearRemovedMemberActivity,
    private readonly queue: string,
  ) {}
  // #endregion

  // #region Methods
  /**
   * Method onApplicationBootstrap
   *
   * @description
   * Registers the schedule and the worker.
   *
   * @returns {Promise<void>} Resolves once registered.
   */
  public async onApplicationBootstrap(): Promise<void> {
    await this.scheduler.schedule(this.queue, '23 * * * *', { key: 'hourly', timeZone: 'UTC' });
    await this.workers.work(this.queue, (job: Job) => this.handle(job));
  }

  /**
   * Method handle
   *
   * @description
   * Runs one cleanup.
   *
   * @param {Pick<Job, 'organizationId' | 'signal'>} job - The job, a system one.
   * @returns {Promise<void>} Resolves once the run ended.
   * @throws {Error} For a job of an organization, which this queue never carries.
   */
  public async handle(job: Pick<Job, 'organizationId' | 'signal'>): Promise<void> {
    if (job.organizationId !== null) {
      throw new Error('The activity cleanup of the removed memberships requires a system job.');
    }
    await this.clear.execute(job.signal);
  }
  // #endregion
}
