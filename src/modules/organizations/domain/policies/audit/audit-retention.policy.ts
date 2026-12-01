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
 * The retention of the log of an organization on its current plan, the latest entitlement applied
 * from `subscription.changed.v1` (`openapi/internal/organization-service.yaml`, "Audit log"). A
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
 * The retention the list and the export answer for an organization (`retentionDays`) and bound
 * their entries by, from the plan the local Billing projection holds, for display only: the purge
 * asks Billing itself. Without a projected plan, the longest retention, so the log never hides an
 * entry the purge may still keep. A downgrade not projected yet may show fewer entries than the
 * purge keeps, never more.
 *
 * @param {string | null} projectedPlan - The plan of the projection, or `null` without one.
 * @returns {number} The retention in days.
 */
export function visibleAuditRetentionDays(projectedPlan: string | null): number {
  return projectedPlan === null
    ? ENTERPRISE_AUDIT_RETENTION_DAYS
    : auditRetentionDaysOf(projectedPlan);
}

/**
 * The oldest instant an entry kept `days` days may have occurred at.
 *
 * @param {number} days - The retention in days.
 * @param {Date} now - The instant of the read.
 * @returns {Date} The lower bound, inclusive.
 */
export function auditRetentionStart(days: number, now: Date): Date {
  return new Date(now.getTime() - days * 86_400_000);
}
