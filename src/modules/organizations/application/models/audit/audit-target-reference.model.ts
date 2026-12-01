/**
 * What an audited action was on, as the recording use case knows it. The recorder resolves the
 * label the contract keeps (`AuditTarget` of `components/audit-log.yaml`) when the entry is
 * recorded: the current name of the organization, the directory name of the account of a
 * membership; an invitation carries its address, a quota and an invitation link have none.
 */
export type AuditTargetReference =
  | { readonly type: 'organization'; readonly id: string }
  | { readonly type: 'member'; readonly id: string }
  | { readonly type: 'invitation'; readonly id: string; readonly email: string }
  | { readonly type: 'invitation-link'; readonly id: string }
  | { readonly type: 'quota'; readonly metric: string };
