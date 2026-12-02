/**
 * Type OrganizationLifecycle
 *
 * @description
 * Where an organization stands in its deletion (`openapi/internal/organization-service.yaml`,
 * "Deletion of an organization"): `active`, the only state anybody has access in;
 * `deletion-scheduled` from the commit of the scheduling until its cancellation or its final
 * deletion, while the membership proof refuses it; `deleted` from the commit of the final deletion
 * until its rows are erased, never served again.
 */
export type OrganizationLifecycle = 'active' | 'deletion-scheduled' | 'deleted';
