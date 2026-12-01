import type {
  InvitationLink,
  InvitationLinkPreview,
} from '@cadenway/contracts/types/internal/organization-service';

import type { InvitationLinkPreviewView } from '../../../../application/projections/invitation-links/invitation-link-preview-view.projection.js';
import type { InvitationLinkView } from '../../../../application/projections/invitation-links/invitation-link-view.projection.js';

/**
 * Function toInvitationLinkResponse
 *
 * @description
 * The `InvitationLink` of the contract, with its token.
 *
 * @param {InvitationLinkView} view - The link.
 * @returns {InvitationLink} The body.
 */
export function toInvitationLinkResponse(view: InvitationLinkView): InvitationLink {
  return {
    id: view.id,
    token: view.token,
    role: view.role,
    validityDays: view.validityDays,
    allowedEmailDomain: view.allowedEmailDomain,
    status: view.status,
    createdBy: { userId: view.createdBy.userId, name: view.createdBy.name },
    createdAt: view.createdAt,
    expiresAt: view.expiresAt,
  };
}

/**
 * Function toInvitationLinkPreviewResponse
 *
 * @description
 * The `InvitationLinkPreview` of the contract, never the token.
 *
 * @param {InvitationLinkPreviewView} view - What the join page shows.
 * @returns {InvitationLinkPreview} The body.
 */
export function toInvitationLinkPreviewResponse(
  view: InvitationLinkPreviewView,
): InvitationLinkPreview {
  return {
    organization: { ...view.organization },
    role: view.role,
    allowedEmailDomain: view.allowedEmailDomain,
    expiresAt: view.expiresAt.toISOString(),
  };
}
