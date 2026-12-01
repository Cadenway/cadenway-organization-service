import { CONFIG } from '@cadenway/nest-common';
import { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { EventConsumers } from '@cadenway/nest-messaging';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import { PURGE_AUDIT_ENTRIES_QUEUE } from '../../../../../../config/job-queues.js';
import { ForgetDeletedAccounts } from '../../../../application/use-cases/commands/audit/forget-deleted-accounts/forget-deleted-accounts.use-case.js';
import { PurgeExpiredAuditEntries } from '../../../../application/use-cases/commands/audit/purge-expired-audit-entries/purge-expired-audit-entries.use-case.js';
import { RecordBillingFact } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.use-case.js';
import { PurgeExpiredAuditEntriesHandler } from '../../../../presentation/jobs/handlers/audit/purge-expired-audit-entries.handler.js';
import { BillingAuditFactsHandler } from '../../../../presentation/messaging/handlers/billing/billing-audit-facts.handler.js';

/** Wires the audit consumers of the Billing facts with their rollout switch. */
export const billingAuditFactsHandlerProvider: FactoryProvider<BillingAuditFactsHandler> = {
  provide: BillingAuditFactsHandler,
  inject: [EventConsumers, RecordBillingFact, CONFIG],
  useFactory: (
    consumers: EventConsumers,
    recordBillingFact: RecordBillingFact,
    config: AppConfig,
  ): BillingAuditFactsHandler =>
    new BillingAuditFactsHandler(
      consumers,
      recordBillingFact,
      config.AUDIT_LOG_BILLING_EVENTS_ENABLED,
    ),
};

/** Wires the hourly purge of the audit log to its system queue. */
export const purgeExpiredAuditEntriesHandlerProvider: FactoryProvider<PurgeExpiredAuditEntriesHandler> =
  {
    provide: PurgeExpiredAuditEntriesHandler,
    inject: [JobWorkerRegistry, JobScheduler, PurgeExpiredAuditEntries, ForgetDeletedAccounts],
    useFactory: (
      workers: JobWorkerRegistry,
      scheduler: JobScheduler,
      purge: PurgeExpiredAuditEntries,
      forget: ForgetDeletedAccounts,
    ): PurgeExpiredAuditEntriesHandler =>
      new PurgeExpiredAuditEntriesHandler(
        workers,
        scheduler,
        purge,
        forget,
        PURGE_AUDIT_ENTRIES_QUEUE,
      ),
  };
