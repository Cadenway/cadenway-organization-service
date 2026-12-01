import { CONFIG, InternalHttpClient, InternalTokenSigner } from '@cadenway/nest-common';
import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { ForgetDeletedAccounts } from '../../../../application/use-cases/commands/audit/forget-deleted-accounts/forget-deleted-accounts.use-case.js';
import { PurgeExpiredAuditEntries } from '../../../../application/use-cases/commands/audit/purge-expired-audit-entries/purge-expired-audit-entries.use-case.js';
import { RecordBillingFact } from '../../../../application/use-cases/commands/audit/record-billing-fact/record-billing-fact.use-case.js';
import { RecordSubscriptionChange } from '../../../../application/use-cases/commands/audit/record-subscription-change/record-subscription-change.use-case.js';
import { ExportAuditLog } from '../../../../application/use-cases/queries/audit/export-audit-log/export-audit-log.use-case.js';
import { ListAuditLog } from '../../../../application/use-cases/queries/audit/list-audit-log/list-audit-log.use-case.js';
import { HttpBillingEntitlements } from '../../../../infrastructure/adapters/billing/billing-entitlements.adapter.js';
import { DrizzleExpiredAuditEntries } from '../../../../infrastructure/persistence/drizzle/repositories/audit/expired-audit-entries.repository.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/** Builds the reading of the audit log on the tenant transactions of the module. */
export const listAuditLogProvider: FactoryProvider<ListAuditLog> = {
  provide: ListAuditLog,
  inject: [UNIT_OF_WORK, CLOCK],
  useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): ListAuditLog =>
    new ListAuditLog(unitOfWork, clock),
};

/** Builds the CSV export of the audit log on the tenant transactions of the module. */
export const exportAuditLogProvider: FactoryProvider<ExportAuditLog> = {
  provide: ExportAuditLog,
  inject: [UNIT_OF_WORK, CLOCK],
  useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): ExportAuditLog =>
    new ExportAuditLog(unitOfWork, clock),
};

/**
 * Builds the recording of the Billing facts in the tenant transaction of their delivery, which
 * follows the per-organization cutover while the v2 subscription entries are recorded.
 */
export const recordBillingFactProvider: FactoryProvider<RecordBillingFact> = {
  provide: RecordBillingFact,
  inject: [UNIT_OF_WORK, CONFIG],
  useFactory: (unitOfWork: OrganizationsUnitOfWork, config: AppConfig): RecordBillingFact =>
    new RecordBillingFact(unitOfWork, config.AUDIT_LOG_SUBSCRIPTION_V2_ENABLED),
};

/** Builds the recording of `subscription.changed.v2` in the tenant transaction of its delivery. */
export const recordSubscriptionChangeProvider: FactoryProvider<RecordSubscriptionChange> = {
  provide: RecordSubscriptionChange,
  inject: [UNIT_OF_WORK],
  useFactory: (unitOfWork: OrganizationsUnitOfWork): RecordSubscriptionChange =>
    new RecordSubscriptionChange(unitOfWork),
};

/**
 * Builds the purge of the audit log on the system runner of the kit, with the signed client of
 * Billing when `BILLING_SERVICE_URL` and the signing key are configured; without it, Billing vetoes
 * every shorter retention, so entries younger than 730 days are kept.
 */
export const purgeExpiredAuditEntriesProvider: FactoryProvider<PurgeExpiredAuditEntries> = {
  provide: PurgeExpiredAuditEntries,
  inject: [SystemTransactionRunner, CONFIG, CLOCK],
  useFactory: async (
    system: SystemTransactionRunner,
    config: AppConfig,
    clock: Clock,
  ): Promise<PurgeExpiredAuditEntries> => {
    const baseUrl: string | undefined = config.BILLING_SERVICE_URL;
    const privateJwk = config.ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK;
    const client: InternalHttpClient | null =
      baseUrl === undefined || privateJwk === undefined
        ? null
        : new InternalHttpClient({
            service: 'billing-service',
            baseUrl,
            signer: await InternalTokenSigner.create({
              issuer: 'organization-service',
              privateJwk,
            }),
            callTimeoutMs: 2_000,
          });
    return new PurgeExpiredAuditEntries(
      new DrizzleExpiredAuditEntries(system),
      new HttpBillingEntitlements(client),
      clock,
    );
  },
};

/** Builds the forgetting of deleted accounts in the audit log on the system runner of the kit. */
export const forgetDeletedAccountsProvider: FactoryProvider<ForgetDeletedAccounts> = {
  provide: ForgetDeletedAccounts,
  inject: [SystemTransactionRunner],
  useFactory: (system: SystemTransactionRunner): ForgetDeletedAccounts =>
    new ForgetDeletedAccounts(new DrizzleExpiredAuditEntries(system)),
};

/** The use cases of the audit log. */
export const auditLogProviders: readonly FactoryProvider[] = [
  listAuditLogProvider,
  exportAuditLogProvider,
  recordBillingFactProvider,
  recordSubscriptionChangeProvider,
  purgeExpiredAuditEntriesProvider,
  forgetDeletedAccountsProvider,
];
