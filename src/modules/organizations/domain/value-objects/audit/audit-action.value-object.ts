import type { AuditCategory } from './audit-category.value-object.js';

/**
 * What an audit entry records, `<entity>.<fact>`, as `AuditAction` of `components/audit-log.yaml`
 * lists it ("Journal d'audit"). The invitation link and the transfer of ownership actions are
 * listed so that the later phases that bring them only record them; the subscription.* actions
 * other than subscription.changed come from subscription.changed.v2 of billing-service.
 */
export type AuditAction =
  | 'organization.created'
  | 'organization.updated'
  | 'organization.logo-changed'
  | 'ownership-transfer.requested'
  | 'ownership-transfer.cancelled'
  | 'organization.ownership-transferred'
  | 'member.joined'
  | 'member.role-changed'
  | 'member.removed'
  | 'invitation.issued'
  | 'invitation.revoked'
  | 'invitation-link.created'
  | 'invitation-link.regenerated'
  | 'invitation-link.disabled'
  | 'subscription.changed'
  | 'quota.threshold-reached'
  | 'subscription.seats-changed'
  | 'subscription.seat-change-scheduled'
  | 'subscription.seat-change-cancelled'
  | 'subscription.plan-change-scheduled'
  | 'subscription.plan-change-cancelled';

/**
 * The category of each action, for the filter of the log (`AuditCategory` of
 * `components/audit-log.yaml`): the transfer of ownership belongs to the organization, the
 * invitation link to the invitations.
 */
const CATEGORIES: Readonly<Record<AuditAction, AuditCategory>> = {
  'organization.created': 'organization',
  'organization.updated': 'organization',
  'organization.logo-changed': 'organization',
  'ownership-transfer.requested': 'organization',
  'ownership-transfer.cancelled': 'organization',
  'organization.ownership-transferred': 'organization',
  'member.joined': 'members',
  'member.role-changed': 'members',
  'member.removed': 'members',
  'invitation.issued': 'invitations',
  'invitation.revoked': 'invitations',
  'invitation-link.created': 'invitations',
  'invitation-link.regenerated': 'invitations',
  'invitation-link.disabled': 'invitations',
  'subscription.changed': 'billing',
  'quota.threshold-reached': 'billing',
  'subscription.seats-changed': 'billing',
  'subscription.seat-change-scheduled': 'billing',
  'subscription.seat-change-cancelled': 'billing',
  'subscription.plan-change-scheduled': 'billing',
  'subscription.plan-change-cancelled': 'billing',
};

/** Every action this service records, in the order of the contract. */
export const AUDIT_ACTIONS: readonly AuditAction[] = Object.keys(CATEGORIES) as AuditAction[];

/**
 * The category an action is filtered under; an entry never carries another one.
 *
 * @param {AuditAction} action - The action.
 * @returns {AuditCategory} Its category.
 */
export function categoryOf(action: AuditAction): AuditCategory {
  return CATEGORIES[action];
}
