import { requireOrganizationId } from '@cadenway/nest-common';
import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq } from 'drizzle-orm';

import type { SeatEntitlementRepository } from '../../../../../application/ports/outbound/persistence/billing/seat-entitlement-repository.port.js';
import type { SeatEntitlement } from '../../../../../domain/value-objects/billing/seat-entitlement.value-object.js';
import { organizationSeatEntitlements } from '../../schemas/billing/organization-seat-entitlement.schema.js';

/** Stores the current seat entitlement in the caller's tenant transaction. */
export class DrizzleSeatEntitlementRepository implements SeatEntitlementRepository {
  // #region Constructor
  /** Binds all reads and writes to the caller's existing transaction. */
  public constructor(private readonly db: TransactionDatabase) {}
  // #endregion

  // #region Methods
  /** Returns the committed projection, or null before the first Billing update. */
  public async find(organizationId: string): Promise<SeatEntitlement | null> {
    this.assertTenant(organizationId);
    const rows = await this.db
      .select({
        plan: organizationSeatEntitlements.plan,
        seatLimit: organizationSeatEntitlements.seatLimit,
        version: organizationSeatEntitlements.version,
      })
      .from(organizationSeatEntitlements)
      .where(eq(organizationSeatEntitlements.organizationId, organizationId))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Writes a newer projection only if the version classified under the lock still matches. */
  public async writeNext(
    organizationId: string,
    expectedVersion: number,
    entitlement: SeatEntitlement,
  ): Promise<boolean> {
    this.assertTenant(organizationId);
    if (entitlement.version <= expectedVersion) return false;
    if (expectedVersion === 0) {
      // No row and a stored Free baseline (version zero) are the same version: both advance.
      const rows = await this.db
        .insert(organizationSeatEntitlements)
        .values({ organizationId, ...entitlement })
        .onConflictDoUpdate({
          target: organizationSeatEntitlements.organizationId,
          set: {
            plan: entitlement.plan,
            seatLimit: entitlement.seatLimit,
            version: entitlement.version,
            updatedAt: new Date(),
          },
          setWhere: eq(organizationSeatEntitlements.version, 0),
        })
        .returning({ organizationId: organizationSeatEntitlements.organizationId });
      return rows.length === 1;
    }
    const rows = await this.db
      .update(organizationSeatEntitlements)
      .set({
        plan: entitlement.plan,
        seatLimit: entitlement.seatLimit,
        version: entitlement.version,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(organizationSeatEntitlements.organizationId, organizationId),
          eq(organizationSeatEntitlements.version, expectedVersion),
        ),
      )
      .returning({ organizationId: organizationSeatEntitlements.organizationId });
    return rows.length === 1;
  }

  /**
   * Stores the Free baseline of version zero when no snapshot is stored.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @param {SeatEntitlement} baseline - The Free baseline.
   * @returns {Promise<void>} Resolves once stored or found.
   */
  public async writeBaseline(organizationId: string, baseline: SeatEntitlement): Promise<void> {
    this.assertTenant(organizationId);
    await this.db
      .insert(organizationSeatEntitlements)
      .values({ organizationId, ...baseline })
      .onConflictDoNothing({ target: organizationSeatEntitlements.organizationId });
  }

  /** Rejects attempts to name a tenant other than the transaction's verified tenant. */
  private assertTenant(organizationId: string): void {
    if (requireOrganizationId() !== organizationId) {
      throw new Error('Seat entitlement organization does not match the current tenant.');
    }
  }
  // #endregion
}
