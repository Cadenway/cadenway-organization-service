import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

/**
 * The transaction advisory lock of the seat admission of an organization, the one
 * `DrizzleMemberRepository.lockSeatAdmission` takes and `ApplySeatEntitlement` holds while it
 * applies a Billing snapshot: whoever reads the applied plan under it sees the last snapshot
 * committed, and a snapshot being applied commits before or after the holder, never in between.
 * Keep the key equal to that method's.
 *
 * @param {string} organizationId - The organization.
 * @returns {SQL} The statement that takes the lock until the transaction ends.
 */
export function seatAdmissionLock(organizationId: string): SQL {
  return sql`select pg_advisory_xact_lock(hashtextextended('organization-seat-admission:' || ${organizationId}::uuid::text, 0))`;
}
