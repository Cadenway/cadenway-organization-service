import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { CompleteDueOrganizationDeletions } from '../../../../application/use-cases/commands/organization-deletions/complete-due-organization-deletions/complete-due-organization-deletions.use-case.js';
import type { EraseDeletedOrganizations } from '../../../../application/use-cases/commands/organization-deletions/erase-deleted-organizations/erase-deleted-organizations.use-case.js';

/**
 * Class DeleteDueOrganizationsHandler
 *
 * @description
 * Schedules the system job `organization.delete-due-organizations` every minute in UTC and, for
 * each of its jobs, carries out the due deletions (`CompleteDueOrganizationDeletions`), then erases
 * the rows of the organizations deleted for good (`EraseDeletedOrganizations`). The business
 * tables are the source of truth, so a missed or doubled tick changes nothing. A failed run is
 * retried by its queue with the defaults of `@cadenway/nest-jobs`; an exhausted one goes to the
 * dead-letter queue, where an operator checks its error and fixes the cause: the next tick resumes
 * the due deletions and the erasures whose lease lapsed.
 */
export class DeleteDueOrganizationsHandler implements OnApplicationBootstrap {
  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Takes the job runtime and the use cases.
   *
   * @param {JobWorkerRegistry} workers - The workers of the job runtime.
   * @param {JobScheduler} scheduler - The schedules of the job runtime.
   * @param {CompleteDueOrganizationDeletions} complete - The final deletions.
   * @param {EraseDeletedOrganizations} erase - The erasures.
   * @param {string} queue - The queue of the job.
   * @constructor
   */
  public constructor(
    private readonly workers: JobWorkerRegistry,
    private readonly scheduler: JobScheduler,
    private readonly complete: CompleteDueOrganizationDeletions,
    private readonly erase: EraseDeletedOrganizations,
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
    await this.scheduler.schedule(this.queue, '* * * * *', {
      key: 'every-minute',
      timeZone: 'UTC',
    });
    await this.workers.work(this.queue, (job: Job) => this.handle(job));
  }

  /**
   * Method handle
   *
   * @description
   * Runs the final deletions, then the erasures.
   *
   * @param {Pick<Job, 'organizationId' | 'signal'>} job - The job, a system one.
   * @returns {Promise<void>} Resolves once the run ended.
   * @throws {Error} For a job of an organization, which this queue never carries.
   */
  public async handle(job: Pick<Job, 'organizationId' | 'signal'>): Promise<void> {
    if (job.organizationId !== null) {
      throw new Error('The deletion of due organizations requires a system job.');
    }
    await this.complete.execute(job.signal);
    await this.erase.execute(job.signal);
  }
  // #endregion
}
