/**
 * The group of an audit action, for the filter of the log (`AuditCategoryRequest` of
 * `components/audit-log.yaml`).
 */
export type AuditCategory = 'organization' | 'members' | 'invitations' | 'billing';

/** Every category, in the order of the contract. */
export const AUDIT_CATEGORIES: readonly AuditCategory[] = [
  'organization',
  'members',
  'invitations',
  'billing',
];
