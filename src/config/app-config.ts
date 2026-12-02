import {
  baseConfigShape,
  internalTokenSignerConfigShape,
  internalTokenVerifierConfigShape,
} from '@cadenway/nest-common';
import type {
  BaseConfig,
  InternalTokenSignerConfig,
  InternalTokenVerifierConfig,
} from '@cadenway/nest-common';
import { databaseConfigShape } from '@cadenway/nest-common/database';
import type { DatabaseConfig } from '@cadenway/nest-common/database';
import { messagingConfigShape } from '@cadenway/nest-messaging';
import type { MessagingConfig } from '@cadenway/nest-messaging';
import { z } from 'zod';

const optionalCursorSecret = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .refine(
      (value) =>
        value.length === 43 && Buffer.from(value, 'base64url').toString('base64url') === value,
      'Expected 32 bytes in canonical base64url.',
    )
    .optional(),
);

/**
 * Type AppConfig
 *
 * @description
 * Variables the running service reads, validated when the application is created: by `loadConfig`
 * in `main.ts` for the options of `createApplication`, and by `ConfigModule` for the providers that
 * inject `CONFIG`.
 *
 * - `NODE_ENV`, `PORT`, `LOG_LEVEL`, `LOG_PRETTY`: `baseConfigShape` of `@cadenway/nest-common`;
 *   `PORT` is required, the others default to `production`, `info` and `false`.
 * - `DATABASE_URL`: the application role of this service's own database (`organization_app`), subject to
 *   row-level security and holding no DDL right.
 * - `DATABASE_TRANSACTION_MAX_ATTEMPTS`: total attempts for retryable database transactions, 3
 *   by default. Set it to 1 to disable retries.
 * - `NATS_URL`, `NATS_USER`, `NATS_PASSWORD`: `messagingConfigShape` of `@cadenway/nest-messaging`.
 *   `NATS_URL` is required; the user (`organization`) and its password are optional for the kit,
 *   which accepts an anonymous local broker, but every broker of Cadenway refuses a connection
 *   without them.
 * - `INTERNAL_TOKEN_AUDIENCE` and `INTERNAL_TOKEN_TRUSTED_ISSUERS`: the `aud` this service accepts
 *   and the public keys of the backends allowed to call it. An optional
 *   issuer-specific fallback supplies public Search, Identity, Task, Realtime, Billing and
 *   Notification keys when the map has no corresponding issuer.
 * - `SEARCH_PROJECTION_CURSOR_SECRET` and `BILLING_AUTHORITY_CURSOR_SECRET`: stable keys for their
 *   respective export cursors, as 32 bytes in canonical base64url.
 * - `ORGANIZATION_SEAT_ENTITLEMENT_EVENTS_ENABLED`: enables the Billing durable independently of
 *   seat admission enforcement. Defaults to false until the broker permissions are deployed.
 * - `BILLING_SERVICE_URL`: Billing, whose signed `getBillingEntitlementInternal` the audit purge
 *   reads to confirm the plan of an organization without a projected one; it signs with
 *   `ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK`. Without it, such an organization keeps the
 *   longest retention.
 * - `AUDIT_LOG_BILLING_EVENTS_ENABLED`: subscribes the two audit log consumers of the Billing facts.
 *   Defaults to false until the broker grants them.
 * - `AUDIT_LOG_QUOTA_V2_ENABLED`: subscribes the audit log consumer of `quota.threshold-reached.v2`,
 *   which records the crossings of the monthly allowances. Independent of
 *   `AUDIT_LOG_BILLING_EVENTS_ENABLED`; defaults to false until the broker grants it.
 * - `ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED`: subscribes the consumer of
 *   `user.activity-recorded.v1`, the last activity of the members, under the same name in the
 *   deployment. Defaults to false until the broker grants it.
 * - `INVITATION_LINK_SECRET`: the key of the invitation link tokens, 32 bytes in canonical
 *   base64url shared by the replicas, from which the digest and the encryption at rest of the
 *   tokens are derived. Without it, the invitation link routes are not served (`404`, which the
 *   gateway answers as `503 upstream.unavailable`).
 * - `INVITATION_BATCH_BUDGET_ENFORCED`: enforces the replay record budget of keyed invitation
 *   batches (`429 invitation.keyed-batch-limit-reached`). Defaults to false: enable it only once
 *   every serving gateway relays that code, and disable it before rolling the gateway back.
 * - `OWNERSHIP_TRANSFERS_ENABLED`: serves the transfer of ownership routes. Defaults to false: the
 *   contract enables them only once identity-service, task-service and realtime-gateway consume
 *   `organization.ownership-transferred.v1`; off, they answer `404` (`503` at the gateway).
 * - `ORGANIZATION_DELETION_ENABLED`: serves the four deletion routes (the scheduling, the deletion
 *   impact, the owner's pending deletions and their cancellation). Defaults to false: the contract
 *   enables them only once every deployed service that keeps data of organizations consumes the
 *   three deletion events and recovers missed deletions ("Rollout of the deletion"); off, they
 *   answer `404` (`503` at the gateway). The access cut, the final deletion job and
 *   `GET /internal/v1/deleted-organizations` do not depend on it. On, it requires
 *   `SEARCH_PROJECTION_CURSOR_SECRET`, which signs the cursor of the deleted organizations.
 * - `STORAGE_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS`, `DOCUMENT_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS`,
 *   `AUTOMATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS` and
 *   `INTEGRATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS`: issuer-specific fallbacks of the trusted
 *   issuers, like the others, for the services that read the deleted organizations.
 *
 * `OTEL_EXPORTER_OTLP_ENDPOINT` is read by `telemetry.ts`, before the application exists.
 */
export type AppConfig = BaseConfig &
  DatabaseConfig &
  MessagingConfig &
  InternalTokenVerifierConfig & {
    readonly SEARCH_PROJECTION_CURSOR_SECRET?: string;
    readonly BILLING_AUTHORITY_CURSOR_SECRET?: string;
    readonly INVITATION_LINK_SECRET?: string;
    readonly IDENTITY_SERVICE_URL?: string;
    readonly BILLING_SERVICE_URL?: string;
    readonly ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK?: InternalTokenSignerConfig['INTERNAL_TOKEN_PRIVATE_JWK'];
    readonly ORGANIZATION_SEAT_QUOTA_ENABLED: boolean;
    readonly ORGANIZATION_SEAT_ENTITLEMENT_EVENTS_ENABLED: boolean;
    readonly AUDIT_LOG_BILLING_EVENTS_ENABLED: boolean;
    readonly AUDIT_LOG_QUOTA_V2_ENABLED: boolean;
    readonly ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED: boolean;
    readonly INVITATION_BATCH_BUDGET_ENFORCED: boolean;
    readonly OWNERSHIP_TRANSFERS_ENABLED: boolean;
    readonly ORGANIZATION_DELETION_ENABLED: boolean;
  };

/**
 * Constant appConfigSchema
 *
 * @description
 * Zod schema of `AppConfig`, composed from the shapes of `@cadenway/nest-common` and
 * `@cadenway/nest-messaging` so the names, defaults and validation stay those of the kit. A missing
 * or invalid variable makes `loadConfig` throw a `ConfigError` that names it without printing its
 * value.
 *
 * @type {z.ZodType<AppConfig>}
 */
export const appConfigSchema: z.ZodType<AppConfig> = z
  .object({
    ...baseConfigShape,
    ...databaseConfigShape,
    ...messagingConfigShape,
    ...internalTokenVerifierConfigShape,
    IDENTITY_SERVICE_URL: z.url({ protocol: /^https?$/u }).optional(),
    BILLING_SERVICE_URL: z.url({ protocol: /^https?$/u }).optional(),
    ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK:
      internalTokenSignerConfigShape.INTERNAL_TOKEN_PRIVATE_JWK.optional(),
    SEARCH_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    IDENTITY_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    TASK_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    REALTIME_GATEWAY_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    BILLING_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    NOTIFICATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    STORAGE_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    DOCUMENT_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    AUTOMATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    INTEGRATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: z.string().trim().optional(),
    SEARCH_PROJECTION_CURSOR_SECRET: optionalCursorSecret,
    BILLING_AUTHORITY_CURSOR_SECRET: optionalCursorSecret,
    INVITATION_LINK_SECRET: optionalCursorSecret,
    ORGANIZATION_SEAT_QUOTA_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    ORGANIZATION_SEAT_ENTITLEMENT_EVENTS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    AUDIT_LOG_BILLING_EVENTS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    AUDIT_LOG_QUOTA_V2_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    ORGANIZATION_MEMBER_ACTIVITY_EVENTS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    INVITATION_BATCH_BUDGET_ENFORCED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    OWNERSHIP_TRANSFERS_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    ORGANIZATION_DELETION_ENABLED: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
  })
  .refine(
    (config) =>
      config.IDENTITY_SERVICE_URL === undefined ||
      config.ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK !== undefined,
    {
      path: ['IDENTITY_SERVICE_URL'],
      error: 'Configure the Organization signing key with the Identity URL.',
    },
  )
  .refine(
    (config) =>
      config.ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK === undefined ||
      config.IDENTITY_SERVICE_URL !== undefined ||
      config.BILLING_SERVICE_URL !== undefined,
    {
      path: ['ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK'],
      error: 'Configure the Identity or the Billing URL the Organization signing key is for.',
    },
  )
  .refine(
    (config) =>
      !config.ORGANIZATION_DELETION_ENABLED || config.SEARCH_PROJECTION_CURSOR_SECRET !== undefined,
    {
      path: ['SEARCH_PROJECTION_CURSOR_SECRET'],
      error: 'Configure the cursor key of the deleted organizations before enabling the deletion.',
    },
  )
  .refine(
    (config) =>
      config.BILLING_SERVICE_URL === undefined ||
      config.ORGANIZATION_SERVICE_INTERNAL_TOKEN_PRIVATE_JWK !== undefined,
    {
      path: ['BILLING_SERVICE_URL'],
      error: 'Configure the Organization signing key with the Billing URL.',
    },
  )
  .transform(
    (
      {
        SEARCH_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: searchKeys,
        IDENTITY_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: identityKeys,
        TASK_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: taskKeys,
        REALTIME_GATEWAY_INTERNAL_TOKEN_PUBLIC_JWKS: realtimeKeys,
        BILLING_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: billingKeys,
        NOTIFICATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: notificationKeys,
        STORAGE_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: storageKeys,
        DOCUMENT_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: documentKeys,
        AUTOMATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: automationKeys,
        INTEGRATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS: integrationKeys,
        SEARCH_PROJECTION_CURSOR_SECRET: searchCursorSecret,
        BILLING_AUTHORITY_CURSOR_SECRET: billingCursorSecret,
        INVITATION_LINK_SECRET: invitationLinkSecret,
        ...baseConfig
      },
      context,
    ): AppConfig => {
      const trusted = { ...baseConfig.INTERNAL_TOKEN_TRUSTED_ISSUERS };
      const fallbacks = [
        ['search-service', 'SEARCH_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', searchKeys],
        ['identity-service', 'IDENTITY_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', identityKeys],
        ['task-service', 'TASK_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', taskKeys],
        ['realtime-gateway', 'REALTIME_GATEWAY_INTERNAL_TOKEN_PUBLIC_JWKS', realtimeKeys],
        ['billing-service', 'BILLING_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', billingKeys],
        [
          'notification-service',
          'NOTIFICATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS',
          notificationKeys,
        ],
        ['storage-service', 'STORAGE_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', storageKeys],
        ['document-service', 'DOCUMENT_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', documentKeys],
        ['automation-service', 'AUTOMATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', automationKeys],
        ['integration-service', 'INTEGRATION_SERVICE_INTERNAL_TOKEN_PUBLIC_JWKS', integrationKeys],
      ] as const;
      for (const [issuer, variable, fragment] of fallbacks) {
        if (!fragment || fragment === 'null' || Object.hasOwn(trusted, issuer)) continue;
        try {
          const keys: unknown = JSON.parse(`[${fragment}]`);
          const issuerConfig =
            internalTokenVerifierConfigShape.INTERNAL_TOKEN_TRUSTED_ISSUERS.safeParse(
              JSON.stringify({ [issuer]: keys }),
            );
          if (issuerConfig.success) {
            Object.assign(trusted, issuerConfig.data);
            continue;
          }
        } catch {
          // Report the variable without its contents.
        }
        context.addIssue({
          code: 'custom',
          path: [variable],
          message: 'Expected comma-separated public Ed25519 JWKs.',
        });
        return z.NEVER;
      }
      return {
        ...baseConfig,
        INTERNAL_TOKEN_TRUSTED_ISSUERS: trusted,
        ...(searchCursorSecret === undefined
          ? {}
          : { SEARCH_PROJECTION_CURSOR_SECRET: searchCursorSecret }),
        ...(billingCursorSecret === undefined
          ? {}
          : { BILLING_AUTHORITY_CURSOR_SECRET: billingCursorSecret }),
        ...(invitationLinkSecret === undefined
          ? {}
          : { INVITATION_LINK_SECRET: invitationLinkSecret }),
      };
    },
  );

/**
 * Interface MigrationConfig
 *
 * @description
 * Variable the one-off migration container reads (`node dist/migrate.js`). The running service
 * never reads it: only the migrator role may change the structure of the database.
 */
export interface MigrationConfig {
  // #region Properties
  /**
   * Property MIGRATION_DATABASE_URL
   *
   * @description
   * Connection string of the migrator role (`organization_migrator`), which owns the tables and runs the
   * DDL. A secret; cadenway-ops passes it from `ORGANIZATION_SERVICE_MIGRATION_DATABASE_URL`.
   *
   * @type {string}
   * @readonly
   */
  readonly MIGRATION_DATABASE_URL: string;
  // #endregion
}

/**
 * Constant migrationConfigSchema
 *
 * @description
 * Zod schema of `MigrationConfig`: a `postgres://` or `postgresql://` URL, like `DATABASE_URL`.
 *
 * @type {z.ZodType<MigrationConfig>}
 */
export const migrationConfigSchema: z.ZodType<MigrationConfig> = z.object({
  MIGRATION_DATABASE_URL: z.url({
    protocol: /^postgres(?:ql)?$/u,
    error: 'Expected the postgres:// URL of the migrator role.',
  }),
});
