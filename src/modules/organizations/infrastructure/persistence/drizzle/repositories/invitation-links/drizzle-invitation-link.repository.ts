import type { TransactionDatabase } from '@cadenway/nest-common/database';
import { and, eq, isNotNull, sql } from 'drizzle-orm';

import type { IssuedInvitationLinkToken } from '../../../../../application/models/invitation-links/issued-invitation-link-token.model.js';
import type { StoredInvitationLink } from '../../../../../application/models/invitation-links/stored-invitation-link.model.js';
import type { InvitationLinkRepository } from '../../../../../application/ports/outbound/persistence/invitation-links/invitation-link-repository.port.js';
import { InvitationLink } from '../../../../../domain/aggregates/invitation-link/invitation-link.aggregate.js';
import type { InvitationLinkDraft } from '../../../../../domain/value-objects/invitation-links/invitation-link-draft.value-object.js';
import { invitationLinks } from '../../schemas/invitation-links/invitation-link.schema.js';

/**
 * Type InvitationLinkRow
 *
 * @description
 * A row of `invitation_links`.
 */
type InvitationLinkRow = typeof invitationLinks.$inferSelect;

/**
 * Function toStoredLink
 *
 * @description
 * The link of a slot row, or `null` when the slot is empty.
 *
 * @param {InvitationLinkRow | undefined} row - The row.
 * @returns {StoredInvitationLink | null} The link and its sealed token.
 */
function toStoredLink(row: InvitationLinkRow | undefined): StoredInvitationLink | null {
  if (
    row?.linkId == null ||
    row.sealedToken === null ||
    row.role === null ||
    row.validityDays === null ||
    row.createdByUserId === null ||
    row.linkCreatedAt === null ||
    row.expiresAt === null
  ) {
    return null;
  }
  return {
    link: InvitationLink.restore({
      id: row.linkId,
      organizationId: row.organizationId,
      role: row.role,
      validityDays: row.validityDays,
      allowedEmailDomain: row.allowedEmailDomain,
      createdByUserId: row.createdByUserId,
      createdAt: row.linkCreatedAt,
      expiresAt: row.expiresAt,
    }),
    sealedToken: row.sealedToken,
  };
}

/**
 * Class DrizzleInvitationLinkRepository
 *
 * @description
 * `InvitationLinkRepository` on `invitation_links`, in the transaction of its unit of work. Every
 * query filters on its organization, under the row-level security of a tenant transaction, except
 * `locate`, which finds a token digest across organizations in a system transaction only, by the
 * unique index on the digest.
 */
export class DrizzleInvitationLinkRepository implements InvitationLinkRepository {
  // #region Properties
  /**
   * Property db
   *
   * @description
   * The Drizzle database of the transaction.
   *
   * @type {TransactionDatabase}
   * @readonly
   */
  private readonly db: TransactionDatabase;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Binds the repository to a transaction.
   *
   * @param {TransactionDatabase} db - The Drizzle database of the transaction.
   * @constructor
   */
  public constructor(db: TransactionDatabase) {
    this.db = db;
  }
  // #endregion

  // #region Methods
  /**
   * Method lockSlot
   *
   * @description
   * Creates the slot of the organization when it has none (`on conflict do nothing`, which waits
   * for a concurrent insert of the same slot), then locks it `FOR UPDATE` and reads its link.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<StoredInvitationLink | null>} The current link, or `null`.
   */
  public async lockSlot(organizationId: string): Promise<StoredInvitationLink | null> {
    await this.db.insert(invitationLinks).values({ organizationId }).onConflictDoNothing();
    const rows: InvitationLinkRow[] = await this.db
      .select()
      .from(invitationLinks)
      .where(eq(invitationLinks.organizationId, organizationId))
      .for('update');
    return toStoredLink(rows[0]);
  }

  /**
   * Method find
   *
   * @description
   * Reads the current link of an organization without a lock.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<StoredInvitationLink | null>} The current link, or `null`.
   */
  public async find(organizationId: string): Promise<StoredInvitationLink | null> {
    const rows: InvitationLinkRow[] = await this.db
      .select()
      .from(invitationLinks)
      .where(eq(invitationLinks.organizationId, organizationId))
      .limit(1);
    return toStoredLink(rows[0]);
  }

  /**
   * Method replace
   *
   * @description
   * Writes the new link in the locked slot, with a new id from `uuidv7()`.
   *
   * @param {InvitationLinkDraft} draft - The new link.
   * @param {IssuedInvitationLinkToken} token - Its token; only the digest and the sealed form are
   * stored.
   * @returns {Promise<StoredInvitationLink>} The stored link.
   * @throws {Error} When the slot of the organization was not locked first.
   */
  public async replace(
    draft: InvitationLinkDraft,
    token: IssuedInvitationLinkToken,
  ): Promise<StoredInvitationLink> {
    const rows: InvitationLinkRow[] = await this.db
      .update(invitationLinks)
      .set({
        linkId: sql`uuidv7()`,
        tokenDigest: token.digest,
        sealedToken: token.sealedToken,
        role: draft.role,
        validityDays: draft.validityDays,
        allowedEmailDomain: draft.allowedEmailDomain,
        createdByUserId: draft.createdByUserId.toLowerCase(),
        linkCreatedAt: draft.createdAt,
        expiresAt: draft.expiresAt,
        version: sql`${invitationLinks.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(invitationLinks.organizationId, draft.organizationId))
      .returning();
    const stored: StoredInvitationLink | null = toStoredLink(rows[0]);
    if (stored === null) {
      throw new Error('The invitation link slot of the organization does not exist.');
    }
    return stored;
  }

  /**
   * Method disable
   *
   * @description
   * Empties the locked slot.
   *
   * @param {string} organizationId - The organization of the transaction.
   * @returns {Promise<void>} Resolves once written.
   */
  public async disable(organizationId: string): Promise<void> {
    await this.db
      .update(invitationLinks)
      .set({
        linkId: null,
        tokenDigest: null,
        sealedToken: null,
        role: null,
        validityDays: null,
        allowedEmailDomain: null,
        createdByUserId: null,
        linkCreatedAt: null,
        expiresAt: null,
        version: sql`${invitationLinks.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(
        and(eq(invitationLinks.organizationId, organizationId), isNotNull(invitationLinks.linkId)),
      );
  }

  /**
   * Method locate
   *
   * @description
   * Finds the link of a token digest across organizations, without a lock.
   *
   * @param {string} tokenDigest - The keyed digest of the token.
   * @returns {Promise<InvitationLink | null>} The link, or `null`.
   */
  public async locate(tokenDigest: string): Promise<InvitationLink | null> {
    const rows: InvitationLinkRow[] = await this.db
      .select()
      .from(invitationLinks)
      .where(eq(invitationLinks.tokenDigest, tokenDigest))
      .limit(1);
    return toStoredLink(rows[0])?.link ?? null;
  }
  // #endregion
}
