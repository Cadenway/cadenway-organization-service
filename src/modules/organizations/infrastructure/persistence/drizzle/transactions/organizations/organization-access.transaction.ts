import type { TransactionScope } from '@cadenway/nest-common/database';
import { eq, sql } from 'drizzle-orm';

import { OrganizationInactiveError } from '../../../../../domain/errors/organization-deletions/organization-inactive.error.js';
import type { OrganizationLifecycle } from '../../../../../domain/value-objects/organizations/organization-lifecycle.value-object.js';
import { lifecycleLockKey } from '../../mappers/organizations/organization-lifecycle.mapper.js';
import { organizations } from '../../schemas/organizations/organization.schema.js';

/**
 * Function shareOrganizationLifecycle
 *
 * @description
 * Takes the lifecycle lock of an organization in shared mode until the commit
 * (`lifecycleLockKey`): writes share it with each other, and a deletion transition, which takes it
 * exclusive as its first lock, waits for them, while a write that starts after a transition waits
 * for its commit. Taken as the first statement of a write, before any row lock, so it never closes
 * a cycle with the row locks of the module.
 *
 * @param {TransactionScope} transaction - The transaction of the write.
 * @param {string} organizationId - The organization it writes.
 * @returns {Promise<void>} Resolves once the lock is held.
 */
export async function shareOrganizationLifecycle(
  transaction: TransactionScope,
  organizationId: string,
): Promise<void> {
  await transaction.db.execute(
    sql`select pg_advisory_xact_lock_shared(${lifecycleLockKey(organizationId)})`,
  );
}

/**
 * Function refuseInactiveOrganization
 *
 * @description
 * The access cut of the deletion (`openapi/internal/organization-service.yaml`, "Deletion of an
 * organization"): the first statements of the tenant transaction of a request read the lifecycle
 * of its organization and refuse one whose deletion is scheduled or done with
 * `OrganizationInactiveError`, which the use cases answer `organization-not-found`, whoever the
 * actor. An organization this transaction cannot see is left to the work, which answers it as
 * before.
 *
 * A write first takes the lifecycle lock in shared mode (`shareOrganizationLifecycle`), then reads
 * the lifecycle: a write that started before a scheduling commits first, the scheduling waiting for
 * it, and one that starts after reads the organization gone, so no change of a member, a role, an
 * invitation, the link or a transfer commits after the access cut. A read-only transaction reads
 * without the lock: a read that started before the scheduling may still answer.
 *
 * @param {TransactionScope} transaction - The tenant transaction of the request.
 * @param {boolean} write - Whether the transaction writes, so takes the lifecycle lock.
 * @returns {Promise<void>} Resolves when the organization is served.
 * @throws {OrganizationInactiveError} For an inactive organization.
 */
export async function refuseInactiveOrganization(
  transaction: TransactionScope,
  write: boolean,
): Promise<void> {
  if (transaction.organizationId === null) {
    return;
  }
  if (write) {
    await shareOrganizationLifecycle(transaction, transaction.organizationId);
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
