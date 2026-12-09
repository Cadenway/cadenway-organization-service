/**
 * Type PendingInvitationStatus
 *
 * @description
 * What the pending list shows of a pending invitation: `pending` ("Expires in {n} days") before
 * its expiry, `expired` ("Expired on {date}") from then on (`Invitation.status` of
 * `openapi/public/members.yaml`).
 *
 * @type {'pending' | 'expired'}
 */
export type PendingInvitationStatus = 'pending' | 'expired';
