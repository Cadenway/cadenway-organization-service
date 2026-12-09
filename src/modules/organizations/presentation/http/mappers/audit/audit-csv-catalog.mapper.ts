/** The sentences of the "Action" cell, one per action this release knows. */
interface AuditCsvActionLabels {
  // #region Properties
  /** `organization.created`. */
  readonly organizationCreated: string;

  /** `organization.updated`. */
  readonly organizationUpdated: string;

  /** `organization.logo-changed`. */
  readonly logoChanged: string;

  /** `ownership-transfer.requested`, naming the proposed owner. */
  readonly ownershipOffered: (person: string) => string;

  /** `ownership-transfer.cancelled`. */
  readonly ownershipTransferCancelled: string;

  /** `organization.ownership-transferred`. */
  readonly ownershipTransferred: string;

  /** `organization.deletion-scheduled`. */
  readonly deletionScheduled: string;

  /** `organization.deletion-cancelled`. */
  readonly deletionCancelled: string;

  /** `member.joined`. */
  readonly memberJoined: string;

  /** `member.role-changed`, naming the member. */
  readonly roleChanged: (person: string) => string;

  /** `member.removed`, naming the member. */
  readonly memberRemoved: (person: string) => string;

  /** `invitation.issued`. */
  readonly invited: string;

  /** `invitation.revoked`. */
  readonly invitationRevoked: string;

  /** `invitation-link.created`. */
  readonly invitationLinkCreated: string;

  /** `invitation-link.regenerated`. */
  readonly invitationLinkRegenerated: string;

  /** `invitation-link.disabled`. */
  readonly invitationLinkDisabled: string;

  /** `subscription.changed`. */
  readonly planChanged: string;

  /** `quota.threshold-reached`. */
  readonly quotaAlert: string;
  // #endregion
}

/**
 * The copy of one language of the audit-log CSV export (`exportAuditLog` of
 * `openapi/public/organizations.yaml`): the headers, the labels of the actions and of their
 * targets, and the name of a former member. Recorded names and addresses never go through it.
 */
export interface AuditCsvCatalog {
  // #region Properties
  /** The header row: date, author, action, target and IP address. */
  readonly headers: readonly [string, string, string, string, string];

  /** The name of an account deleted since. */
  readonly formerMember: string;

  /** The labels of the roles. */
  readonly roles: Readonly<Record<string, string>>;

  /** The labels of the plans. */
  readonly plans: Readonly<Record<string, string>>;

  /** The labels of the quota metrics and monthly allowances. */
  readonly metrics: Readonly<Record<string, string>>;

  /** The labels of the members of the organization profile. */
  readonly fields: Readonly<Record<string, string>>;

  /** Why a transfer of ownership ended without happening. */
  readonly reasons: Readonly<Record<string, string>>;

  /** The sentences of the "Action" cell. */
  readonly actions: AuditCsvActionLabels;

  /** The validity of an invitation link, from its number of days. */
  readonly validityDays: (days: string) => string;

  /** A quota threshold, from the label of its metric and its percentage. */
  readonly threshold: (metric: string, percent: string) => string;
  // #endregion
}

/** The English copy, the default of the export (`openapi/public/organizations.yaml`). */
export const ENGLISH_AUDIT_CSV_CATALOG: AuditCsvCatalog = {
  headers: ['Date', 'Author', 'Action', 'Target', 'IP address'],
  formerMember: 'Former member',
  roles: { owner: 'Owner', admin: 'Administrator', member: 'Member', guest: 'Guest' },
  plans: { free: 'Free', team: 'Team', enterprise: 'Enterprise' },
  metrics: {
    seats: 'Seats',
    storage: 'Storage',
    'api-calls': 'API calls (month)',
    'automation-runs': 'Automation runs (month)',
  },
  fields: {
    name: 'Name',
    slug: 'Address',
    description: 'Description',
    website: 'Website',
    defaultLanguage: 'Default language',
  },
  reasons: {
    cancelled: 'Cancelled',
    replaced: 'Replaced',
    declined: 'Declined',
    'recipient-ineligible': 'Recipient not eligible',
    'organization-deletion-scheduled': 'Organization deletion scheduled',
  },
  actions: {
    organizationCreated: 'created the organization',
    organizationUpdated: 'updated the organization profile',
    logoChanged: 'changed the organization logo',
    ownershipOffered: (person: string): string =>
      `offered ownership of the organization to ${person}`,
    ownershipTransferCancelled: 'cancelled the ownership transfer',
    ownershipTransferred: 'transferred ownership of the organization',
    deletionScheduled: 'scheduled the deletion of the organization',
    deletionCancelled: 'cancelled the deletion of the organization',
    memberJoined: 'joined the organization',
    roleChanged: (person: string): string => `changed the role of ${person}`,
    memberRemoved: (person: string): string => `removed ${person}`,
    invited: 'invited',
    invitationRevoked: 'revoked the invitation',
    invitationLinkCreated: 'created the invitation link',
    invitationLinkRegenerated: 'regenerated the invitation link',
    invitationLinkDisabled: 'disabled the invitation link',
    planChanged: 'changed plan',
    quotaAlert: 'sent a quota alert',
  },
  validityDays: (days: string): string => `${days} days`,
  threshold: (metric: string, percent: string): string => `${metric} at ${percent}%`,
};
