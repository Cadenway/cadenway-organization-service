import { CONFIG } from '@cadenway/nest-common';
import { JobScheduler, JobWorkerRegistry } from '@cadenway/nest-jobs/runtime';
import { EventConsumers } from '@cadenway/nest-messaging';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import {
  FORGET_DELETED_ACCOUNTS_QUEUE,
  PURGE_AUDIT_ENTRIES_QUEUE,
} from '../../../../../../config/job-queues.js';
import { ForgetDeletedAccounts } from '../../../../application/use-cases/commands/audit/forget-deleted-accounts/forget-deleted-accounts.use-case.js';
import { PurgeExpiredAuditEntries } from '../../../../application/use-cases/commands/audit/purge-expired-audit-entries/purge-expired-audit-entries.use-case.js';
import { RecordBillingFact } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.use-case.js';
import { RecordSubscriptionChange } from '../../../../application/use-cases/commands/audit/record-subscription-change/record-subscription-change.use-case.js';
import { ForgetDeletedAccountsHandler } from '../../../../presentation/jobs/handlers/audit/forget-deleted-accounts.handler.js';
import { PurgeExpiredAuditEntriesHandler } from '../../../../presentation/jobs/handlers/audit/purge-expired-audit-entries.handler.js';
import { BillingAuditFactsHandler } from '../../../../presentation/messaging/handlers/billing/billing-audit-facts.handler.js';

/** Wires the audit consumers of the Billing facts with their rollout switches. */
export const billingAuditFactsHandlerProvider: FactoryProvider<BillingAuditFactsHandler> = {
  provide: BillingAuditFactsHandler,
  inject: [EventConsumers, RecordBillingFact, RecordSubscriptionChange, CONFIG],
  useFactory: (
    consumers: EventConsumers,
    recordBillingFact: RecordBillingFact,
    recordSubscriptionChange: RecordSubscriptionChange,
    config: AppConfig,
  ): BillingAuditFactsHandler =>
    new BillingAuditFactsHandler(
      consumers,
      recordBillingFact,
      recordSubscriptionChange,
      config.AUDIT_LOG_BILLING_EVENTS_ENABLED,
      config.AUDIT_LOG_SUBSCRIPTION_V2_ENABLED,
    ),
};

/** Wires the hourly purge of the audit log to its system queue. */
export const purgeExpiredAuditEntriesHandlerProvider: FactoryProvider<PurgeExpiredAuditEntriesHandler> =
  {
    provide: PurgeExpiredAuditEntriesHandler,
    inject: [JobWorkerRegistry, JobScheduler, PurgeExpiredAuditEntries],
    useFactory: (
      workers: JobWorkerRegistry,
      scheduler: JobScheduler,
      purge: PurgeExpiredAuditEntries,
    ): PurgeExpiredAuditEntriesHandler =>
      new PurgeExpiredAuditEntriesHandler(workers, scheduler, purge, PURGE_AUDIT_ENTRIES_QUEUE),
  };

/** Wires the erasure of deleted accounts in the audit log to its own system queue. */
export const forgetDeletedAccountsHandlerProvider: FactoryProvider<ForgetDeletedAccountsHandler> = {
  provide: ForgetDeletedAccountsHandler,
  inject: [JobWorkerRegistry, JobScheduler, ForgetDeletedAccounts],
  useFactory: (
    workers: JobWorkerRegistry,
    scheduler: JobScheduler,
    forget: ForgetDeletedAccounts,
  ): ForgetDeletedAccountsHandler =>
    new ForgetDeletedAccountsHandler(workers, scheduler, forget, FORGET_DELETED_ACCOUNTS_QUEUE),
};
