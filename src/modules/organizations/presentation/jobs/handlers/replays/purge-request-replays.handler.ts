import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { PurgeRequestReplays } from '../../../../application/use-cases/commands/replays/purge-request-replays/purge-request-replays.use-case.js';

/**
 * Class PurgeRequestReplaysHandler
 *
 * @description
 * Schedules the system job `organization.purge-request-replays` every ten minutes in UTC and runs
 * `PurgeRequestReplays` for each of its jobs. A failed run is retried by its queue with the
 * defaults of `@cadenway/nest-jobs`; an exhausted one goes to the dead-letter queue, where an
 * operator checks its error and fixes the cause: the next tick deletes what is left.
 */
export class PurgeRequestReplaysHandler implements OnApplicationBootstrap {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the job runtime and the use case.
   *
   * @param {JobWorkerRegistry} workers - The workers of the job runtime.
   * @param {JobScheduler} scheduler - The schedules of the job runtime.
   * @param {PurgeRequestReplays} purge - The use case.
   * @param {string} queue - The queue of the job.
   * @constructor
   */
  public constructor(
    private readonly workers: JobWorkerRegistry,
    private readonly scheduler: JobScheduler,
    private readonly purge: PurgeRequestReplays,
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
    await this.scheduler.schedule(this.queue, '*/10 * * * *', {
      key: 'every-ten-minutes',
      timeZone: 'UTC',
    });
    await this.workers.work(this.queue, (job: Job) => this.handle(job));
  }

  /**
   * Method handle
   *
   * @description
   * Runs one purge.
   *
   * @param {Pick<Job, 'organizationId' | 'signal'>} job - The job, a system one.
   * @returns {Promise<void>} Resolves once the run ended.
   * @throws {Error} For a job of an organization, which this queue never carries.
   */
  public async handle(job: Pick<Job, 'organizationId' | 'signal'>): Promise<void> {
    if (job.organizationId !== null) {
      throw new Error('The purge of the replay records requires a system job.');
    }
    await this.purge.execute(job.signal);
  }
  // #endregion
}
