import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { ForgetDeletedAccounts } from '../../../../application/use-cases/commands/audit/forget-deleted-accounts/forget-deleted-accounts.use-case.js';
import type { PurgeExpiredAuditEntries } from '../../../../application/use-cases/commands/audit/purge-expired-audit-entries/purge-expired-audit-entries.use-case.js';

/**
 * The system schedule `organization.purge-audit-entries`, every hour at minute 17 in UTC: deletes
 * the audit entries past the retention of their organization's confirmed plan, then clears the
 * names deleted accounts still carry, both in bounded batches. A failed run is retried by the
 * queue with its backoff, and the next hour continues what a run left; doing either again is
 * harmless. An exhausted run goes to the dead-letter queue: an operator checks its error, fixes the
 * cause and lets the next tick drain the backlog.
 */
export class PurgeExpiredAuditEntriesHandler implements OnApplicationBootstrap {
  // #region Constructor
  /** Receives the job runtime, the two maintenance steps and the queue name. */
  public constructor(
    private readonly workers: JobWorkerRegistry,
    private readonly scheduler: JobScheduler,
    private readonly purge: Pick<PurgeExpiredAuditEntries, 'execute'>,
    private readonly forget: Pick<ForgetDeletedAccounts, 'execute'>,
    private readonly queue: string,
  ) {}
  // #endregion

  // #region Methods
  /** Registers the hourly schedule and the worker. */
  public async onApplicationBootstrap(): Promise<void> {
    await this.scheduler.schedule(this.queue, '17 * * * *', { key: 'hourly', timeZone: 'UTC' });
    await this.workers.work(this.queue, (job: Job) => this.handle(job));
  }

  /**
   * Runs the maintenance of one tick; a system job only.
   *
   * @param {Pick<Job, 'organizationId' | 'signal'>} job - The job.
   * @returns {Promise<void>} Resolves once the run ends.
   */
  public async handle(job: Pick<Job, 'organizationId' | 'signal'>): Promise<void> {
    if (job.organizationId !== null) throw new Error('The audit purge requires a system job.');
    await this.purge.execute(job.signal);
    await this.forget.execute(job.signal);
  }
  // #endregion
}
