import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { ForgetDeletedAccounts } from '../../../../application/use-cases/commands/audit/forget-deleted-accounts/forget-deleted-accounts.use-case.js';

/**
 * The system schedule `organization.forget-deleted-accounts`, every 10 minutes in UTC: clears the
 * names deleted accounts still carry in the audit log, in bounded batches. A queue of its own, so
 * the erasure keeps its own retries and dead letter whatever the retention purge meets (Billing
 * down, a large backlog). A failed run is retried with the queue's backoff and the next tick
 * continues; clearing a name again is harmless. An exhausted run goes to the dead-letter queue: an
 * operator checks its error, fixes the cause and lets the next tick catch up; the names stay
 * hidden when read meanwhile.
 */
export class ForgetDeletedAccountsHandler implements OnApplicationBootstrap {
  // #region Constructor
  /** Receives the job runtime, the erasure and the queue name. */
  public constructor(
    private readonly workers: JobWorkerRegistry,
    private readonly scheduler: JobScheduler,
    private readonly forget: Pick<ForgetDeletedAccounts, 'execute'>,
    private readonly queue: string,
  ) {}
  // #endregion

  // #region Methods
  /** Registers the schedule and the worker. */
  public async onApplicationBootstrap(): Promise<void> {
    await this.scheduler.schedule(this.queue, '*/10 * * * *', {
      key: 'every-ten-minutes',
      timeZone: 'UTC',
    });
    await this.workers.work(this.queue, (job: Job) => this.handle(job));
  }

  /**
   * Runs the erasure of one tick; a system job only.
   *
   * @param {Pick<Job, 'organizationId' | 'signal'>} job - The job.
   * @returns {Promise<void>} Resolves once the run ends.
   */
  public async handle(job: Pick<Job, 'organizationId' | 'signal'>): Promise<void> {
    if (job.organizationId !== null) {
      throw new Error('The erasure of deleted accounts requires a system job.');
    }
    await this.forget.execute(job.signal);
  }
  // #endregion
}
