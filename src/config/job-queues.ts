import type { JobQueueDeclaration } from '@cadenway/nest-jobs/provisioning';

/** System-only queue that expires pending logo upload reservations. */
export const EXPIRE_ORGANIZATION_LOGO_UPLOADS_QUEUE: string = 'organization.expire-logo-uploads';

/** System-only queue that deletes expired replay records of keyed invitation batches. */
export const PURGE_INVITATION_BATCH_REPLAYS_QUEUE: string =
  'organization.purge-invitation-batch-replays';

/** System-only queue that deletes the audit entries past the retention of their plan. */
export const PURGE_AUDIT_ENTRIES_QUEUE: string = 'organization.purge-audit-entries';

/** System-only queue that clears the names deleted accounts still carry in the audit log. */
export const FORGET_DELETED_ACCOUNTS_QUEUE: string = 'organization.forget-deleted-accounts';

/** System-only queue that deletes the expired replay records of the invitation link and transfers. */
export const PURGE_REQUEST_REPLAYS_QUEUE: string = 'organization.purge-request-replays';

/** System-only queue that carries out the due deletions of organizations and erases their rows. */
export const DELETE_DUE_ORGANIZATIONS_QUEUE: string = 'organization.delete-due-organizations';

/** System-only queue that clears the last activity removed memberships still hold. */
export const CLEAR_REMOVED_MEMBER_ACTIVITY_QUEUE: string =
  'organization.clear-removed-member-activity';

/** System-only queue that deletes the expired replay records of keyed organization creations. */
export const PURGE_ORGANIZATION_CREATION_REPLAYS_QUEUE: string =
  'organization.purge-organization-creation-replays';

/** Shared by the migrator and the running scheduler and worker. */
export const jobQueues: readonly JobQueueDeclaration[] = [
  {
    name: EXPIRE_ORGANIZATION_LOGO_UPLOADS_QUEUE,
    expireInSeconds: 60,
  },
  {
    name: PURGE_INVITATION_BATCH_REPLAYS_QUEUE,
    expireInSeconds: 60,
  },
  {
    name: PURGE_AUDIT_ENTRIES_QUEUE,
    expireInSeconds: 300,
  },
  {
    name: FORGET_DELETED_ACCOUNTS_QUEUE,
    expireInSeconds: 300,
  },
  {
    name: PURGE_REQUEST_REPLAYS_QUEUE,
    expireInSeconds: 120,
  },
  {
    name: DELETE_DUE_ORGANIZATIONS_QUEUE,
    expireInSeconds: 300,
  },
  {
    name: CLEAR_REMOVED_MEMBER_ACTIVITY_QUEUE,
    expireInSeconds: 300,
  },
  {
    name: PURGE_ORGANIZATION_CREATION_REPLAYS_QUEUE,
    expireInSeconds: 120,
  },
];
