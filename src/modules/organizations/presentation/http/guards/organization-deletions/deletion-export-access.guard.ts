import { principalOf, ProblemException } from '@cadenway/nest-common';

/** Issuers allowed to reconcile the deletion state of organizations. */
export const DELETION_EXPORT_ISSUERS = [
  'identity-service',
  'task-service',
  'storage-service',
  'document-service',
  'notification-service',
  'automation-service',
  'integration-service',
  'search-service',
  'billing-service',
  'realtime-gateway',
] as const;

/** Refuses a delegated actor or an organization-scoped token on cross-organization reads. */
export function requireDeletionExportPrincipal(request: object): void {
  const principal = principalOf(request);
  if (
    principal?.actor.type !== 'system' ||
    principal.actor.id !== principal.issuer ||
    principal.role !== null ||
    principal.scopes.length !== 0
  ) {
    throw new ProblemException({ status: 403, code: 'auth.actor-not-allowed' });
  }
  if (principal.organizationId !== null) {
    throw new ProblemException({ status: 403, code: 'auth.organization-not-allowed' });
  }
}
