/**
 * Who did an audited action, as the recording use case knows it: an account, whose name the
 * recorder reads from the user directory, or a service of the system, which has no name
 * (`AuditActor` of `components/audit-log.yaml`; an action made with a personal API token is
 * recorded as its user).
 */
export type AuditActorReference =
  | { readonly type: 'user'; readonly id: string }
  | { readonly type: 'system'; readonly id: 'organization-service' | 'billing-service' };
