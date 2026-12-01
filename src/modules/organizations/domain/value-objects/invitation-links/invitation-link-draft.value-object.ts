import type { InvitationLinkSettings } from './invitation-link-settings.value-object.js';

/**
 * Interface InvitationLinkDraft
 *
 * @description
 * A link about to replace the current one of its organization: its settings, who created it and
 * when it stops working. PostgreSQL gives it its id; infrastructure gives it its token.
 */
export interface InvitationLinkDraft extends InvitationLinkSettings {
  // #region Properties
  /**
   * Property organizationId
   *
   * @description
   * The organization of the link.
   *
   * @type {string}
   * @readonly
   */
  readonly organizationId: string;

  /**
   * Property createdByUserId
   *
   * @description
   * The owner or admin who created or regenerated it.
   *
   * @type {string}
   * @readonly
   */
  readonly createdByUserId: string;

  /**
   * Property createdAt
   *
   * @description
   * When it was created or regenerated.
   *
   * @type {Date}
   * @readonly
   */
  readonly createdAt: Date;

  /**
   * Property expiresAt
   *
   * @description
   * `createdAt` plus `validityDays` days.
   *
   * @type {Date}
   * @readonly
   */
  readonly expiresAt: Date;
  // #endregion
}
