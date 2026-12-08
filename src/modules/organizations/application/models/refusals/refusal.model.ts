/**
 * Type Refusal
 *
 * @description
 * Why a use case of the organizations module refused a request, with what the caller needs to
 * explain it. The presentation answers each with the status and the stable code of
 * `openapi/internal/organization-service.yaml`.
 *
 * @type {object}
 */
export type Refusal =
  | { readonly reason: 'invalid-field'; readonly field: string; readonly code: string }
  | { readonly reason: 'invalid-header'; readonly header: string; readonly code: string }
  | { readonly reason: 'organization-not-found' }
  | { readonly reason: 'role-forbidden' }
  | { readonly reason: 'slug-taken'; readonly slug: string }
  | { readonly reason: 'slug-invalid'; readonly slug: string }
  | { readonly reason: 'slug-reserved'; readonly slug: string }
  | { readonly reason: 'version-mismatch'; readonly version: number }
  | { readonly reason: 'member-not-found' }
  | { readonly reason: 'owner-protected' }
  | { readonly reason: 'seat-quota-exceeded' }
  | { readonly reason: 'invitation-not-found' }
  | { readonly reason: 'invitation-email-mismatch' }
  | { readonly reason: 'invitation-revoked' }
  | { readonly reason: 'invitation-answered'; readonly status: 'accepted' | 'refused' }
  | { readonly reason: 'invitation-expired'; readonly expiresAt: Date }
  | { readonly reason: 'invitation-resend-throttled'; readonly resendAvailableAt: Date }
  | {
      readonly reason: 'invitation-daily-limit-reached';
      readonly remaining: number;
      readonly nextAvailableAt: Date;
    }
  | { readonly reason: 'invitation-keyed-batch-limit-reached'; readonly nextAvailableAt: Date }
  | { readonly reason: 'idempotency-key-reused' }
  | { readonly reason: 'idempotency-request-in-progress' }
  | { readonly reason: 'idempotency-key-expired' }
  | {
      readonly reason: 'organization-keyed-creation-limit-reached';
      readonly nextAvailableAt: Date;
    }
  | { readonly reason: 'audit-export-row-limit-reached'; readonly maxRows: number }
  | { readonly reason: 'invitation-link-not-found' }
  | { readonly reason: 'invitation-link-expired'; readonly expiresAt: Date }
  | {
      readonly reason: 'invitation-link-email-domain-mismatch';
      readonly allowedEmailDomain: string;
    }
  | { readonly reason: 'invitation-link-replay-superseded'; readonly invitationLinkId: string }
  | { readonly reason: 'keyed-write-rate-limited'; readonly nextAvailableAt: Date }
  | { readonly reason: 'ownership-transfer-not-found' }
  | { readonly reason: 'ownership-transfer-not-pending'; readonly status: string }
  | { readonly reason: 'ownership-transfer-replay-superseded'; readonly transferId: string }
  | { readonly reason: 'ownership-transfer-recipient-ineligible'; readonly role: string }
  | { readonly reason: 'organization-deletion-scheduled'; readonly deleteAt: Date }
  | { readonly reason: 'organization-deletion-replay-superseded'; readonly deletionId: string }
  | { readonly reason: 'organization-deletion-confirmation-mismatch' }
  | { readonly reason: 'organization-deletion-not-found' }
  | { readonly reason: 'user-not-found' }
  | { readonly reason: 'user-not-synchronized' };
