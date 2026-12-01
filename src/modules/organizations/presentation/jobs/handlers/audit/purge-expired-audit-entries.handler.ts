import type { Job, JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { Logger } from '@nestjs/common';
import type { OnApplicationBootstrap } from '@nestjs/common';

import type { PurgeOutcome } from '../../../../application/models/audit/purge-outcome.model.js';
import type { PurgeExpiredAuditEntries } from '../../../../application/use-cases/commands/audit/purge-expired-audit-entries/purge-expired-audit-entries.use-case.js';

/**
 * The system schedule `organization.purge-audit-entries`, every hour at minute 17 in UTC: deletes
 * the audit entries past the retention of their organization's plan, in bounded batches. A failed
 * run is retried by the queue with its backoff, and the next hour continues what a run left;
 * deleting expired entries again is harmless. An exhausted run goes to the dead-letter queue: an
 * operator checks its error, fixes the cause and lets the next tick drain the backlog. A run that
 * skipped organizations logs one `warn` with counts only: those whose plan Billing did not confirm,
 * by reason, apart from a valid `enterprise` veto, and those whose own purge failed.
 */
export class PurgeExpiredAuditEntriesHandler implements OnApplicationBootstrap {
  // #region Properties
  /** Logger of the job, routed to the JSON logs of the kit; it writes counts only. */
  private readonly logger: Logger = new Logger(PurgeExpiredAuditEntriesHandler.name);
  // #endregion

  // #region Constructor
  /** Receives the job runtime, the purge and the queue name. */
  public constructor(
    private readonly workers: JobWorkerRegistry,
    private readonly scheduler: JobScheduler,
    private readonly purge: Pick<PurgeExpiredAuditEntries, 'execute'>,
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
    const outcome: PurgeOutcome = await this.purge.execute(job.signal);
    const unconfirmed: number = Object.values(outcome.unconfirmed).reduce((sum, n) => sum + n, 0);
    if (unconfirmed > 0 || outcome.failedOrganizations > 0) {
      this.logger.warn(
        {
          unconfirmedOrganizations: unconfirmed,
          ...outcome.unconfirmed,
          failedOrganizations: outcome.failedOrganizations,
          deleted: outcome.deleted,
        },
        'audit purge kept the entries of organizations it could not confirm or purge',
      );
    }
  }
  // #endregion
}
