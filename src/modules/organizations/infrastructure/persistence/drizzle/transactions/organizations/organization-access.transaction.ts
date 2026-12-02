import type { TransactionScope } from '@cadenway/nest-common/database';
import { eq } from 'drizzle-orm';

import { OrganizationInactiveError } from '../../../../../domain/errors/organization-deletions/organization-inactive.error.js';
import type { OrganizationLifecycle } from '../../../../../domain/value-objects/organizations/organization-lifecycle.value-object.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';

/**
 * Function refuseInactiveOrganization
 *
 * @description
 * The access cut of the deletion (`openapi/internal/organization-service.yaml`, "Deletion of an
 * organization"): the first statement of the tenant transaction of a request reads the lifecycle
 * of its organization and refuses one whose deletion is scheduled or done with
 * `OrganizationInactiveError`, which the use cases answer `organization-not-found`, whoever the
 * actor. An organization this transaction cannot see is left
 * to the work, which answers it as before.
 *
 * The read takes no lock: a request that passed it before a scheduling committed may still finish.
 * The writes that must not survive the scheduling read the lifecycle again under a lock the
 * scheduling takes too: the acceptance of a transfer under the organization (`FOR NO KEY UPDATE`,
 * the first lock of every deletion transition), its refusal under the transfer, a rotation of the
 * invitation link and the acceptance of the link under the slot, the acceptance of an invitation
 * under the invitation.
 *
 * @param {TransactionScope} transaction - The tenant transaction of the request.
 * @returns {Promise<void>} Resolves when the organization is served.
 * @throws {OrganizationInactiveError} For an inactive organization.
 */
export async function refuseInactiveOrganization(transaction: TransactionScope): Promise<void> {
  if (transaction.organizationId === null) {
    return;
  }
  const rows: { lifecycle: OrganizationLifecycle }[] = await transaction.db
    .select({ lifecycle: organizations.lifecycle })
    .from(organizations)
    .where(eq(organizations.id, transaction.organizationId))
    .limit(1);
  const lifecycle: OrganizationLifecycle | undefined = rows[0]?.lifecycle;
  if (lifecycle !== undefined && lifecycle !== 'active') {
    throw new OrganizationInactiveError();
  }
}
