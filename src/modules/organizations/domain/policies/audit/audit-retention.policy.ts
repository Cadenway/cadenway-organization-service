/**
 * How many days the log keeps an entry on any plan but `enterprise`: "Actions sensibles des 90
 * derniers jours" (mockup, Organisation › Journal d'audit; `retentionDays` of `AuditEntryPage`).
 */
export const STANDARD_AUDIT_RETENTION_DAYS: number = 90;

/**
 * How many days the log keeps an entry on the plan `enterprise`: "Journal d’audit sur 2 ans"
 * (mockup, Facturation; `retentionDays` of `AuditEntryPage`).
 */
export const ENTERPRISE_AUDIT_RETENTION_DAYS: number = 730;

/** The plan that keeps the log two years. */
export const ENTERPRISE_PLAN: string = 'enterprise';

/**
 * The retention of the log of an organization on its applied plan, the latest entitlement applied
 * from `subscription.changed.v1` (`openapi/internal/organization-service.yaml`, "Audit log"), the
 * legacy Free baseline while none is. A
 * change of plan applies to the entries already kept; any plan but `enterprise`, an unknown later
 * one included, keeps 90 days.
 *
 * @param {string} plan - The current plan of the organization.
 * @returns {number} The retention in days.
 */
export function auditRetentionDaysOf(plan: string): number {
  return plan === ENTERPRISE_PLAN ? ENTERPRISE_AUDIT_RETENTION_DAYS : STANDARD_AUDIT_RETENTION_DAYS;
}

/**
 * The oldest instant an entry kept `days` days may have occurred at, on the clock of the service:
 * the one bound the list and the export keep from (inclusive) and the purge deletes before
 * (exclusive), so an entry the purge may delete is never one a read still shows.
 *
 * @param {number} days - The retention in days.
 * @param {Date} now - The instant of the read or of the deletion.
 * @returns {Date} The lower bound, inclusive.
 */
export function auditRetentionStart(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}
