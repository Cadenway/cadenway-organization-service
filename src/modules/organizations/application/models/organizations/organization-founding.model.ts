import type { EmailAddress } from '../../../domain/value-objects/email/email-address.value-object.js';
import type { OrganizationDraft } from '../../../domain/value-objects/organizations/organization-draft.value-object.js';

/**
 * Interface OrganizationFounding
 *
 * @description
 * A creation form once checked: its creator, the organization to store, the distinct addresses to
 * invite and the instant of the creation.
 */
export interface OrganizationFounding {
  // #region Properties
  /**
   * Property actorUserId
   *
   * @description
   * The user of the verified internal token, the future owner.
   *
   * @type {string}
   * @readonly
   */
  readonly actorUserId: string;

  /**
   * Property clientAddress
   *
   * @description
   * The client address the gateway forwarded, for the audit log, or `null`.
   *
   * @type {string | null | undefined}
   * @readonly
   */
  readonly clientAddress?: string | null;

  /**
   * Property draft
   *
   * @description
   * The organization to store.
   *
   * @type {OrganizationDraft}
   * @readonly
   */
  readonly draft: OrganizationDraft;

  /**
   * Property addresses
   *
   * @description
   * The distinct addresses to invite as `member`, in order.
   *
   * @type {readonly EmailAddress[]}
   * @readonly
   */
  readonly addresses: readonly EmailAddress[];

  /**
   * Property now
   *
   * @description
   * The instant of the creation.
   *
   * @type {Date}
   * @readonly
   */
  readonly now: Date;
  // #endregion
}
