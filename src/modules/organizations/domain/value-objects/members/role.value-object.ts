/**
 * Type Role
 *
 * @description
 * Role of a member (decision 1 of P2b): `owner` ("Owner", the creator, one per
 * organization), `admin` ("Administrator"), `member` ("Member") or `guest` ("Guest").
 *
 * @type {'owner' | 'admin' | 'member' | 'guest'}
 */
export type Role = 'owner' | 'admin' | 'member' | 'guest';

/**
 * Constant ROLES
 *
 * @description
 * Every role, in the order of the filter tabs of "Members" (`Organisation.dc.html`).
 *
 * @type {readonly Role[]}
 */
export const ROLES: readonly Role[] = ['owner', 'admin', 'member', 'guest'];
