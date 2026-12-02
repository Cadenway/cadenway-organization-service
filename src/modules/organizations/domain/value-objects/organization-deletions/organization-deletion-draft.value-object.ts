import type { OrganizationDeletionState } from './organization-deletion-state.value-object.js';

/**
 * Type OrganizationDeletionDraft
 *
 * @description
 * A deletion not stored yet: PostgreSQL assigns its id.
 *
 * @type {Omit<OrganizationDeletionState, 'id'>}
 */
export type OrganizationDeletionDraft = Omit<OrganizationDeletionState, 'id'>;
