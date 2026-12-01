import { InvitationLinkDomainMismatchError } from '../../errors/invitation-links/invitation-link-domain-mismatch.error.js';
import { InvitationLinkExpiredError } from '../../errors/invitation-links/invitation-link-expired.error.js';
import type { EmailAddress } from '../../value-objects/email/email-address.value-object.js';
import type { InvitationLinkDraft } from '../../value-objects/invitation-links/invitation-link-draft.value-object.js';
import type { InvitationLinkSettings } from '../../value-objects/invitation-links/invitation-link-settings.value-object.js';
import type { InvitationLinkState } from '../../value-objects/invitation-links/invitation-link-state.value-object.js';

/**
 * Constant DAY_MS
 *
 * @description
 * One day in milliseconds.
 *
 * @type {number}
 */
const DAY_MS: number = 86_400_000;

/**
 * Class InvitationLink
 *
 * @description
 * The reusable invitation link of an organization ("Lien d'invitation",
 * `openapi/public/members.yaml`): it grants `member`, works for 1, 7 or 30 days after its creation
 * or its last regeneration, and may be kept to one address domain, compared without regard to
 * case, subdomains excluded. An organization has at most one; a creation or a regeneration gives a
 * new id and a new token and ends the previous ones.
 */
export class InvitationLink {
  // #region Properties
  /**
   * Property state
   *
   * @description
   * The stored link.
   *
   * @type {InvitationLinkState}
   * @readonly
   */
  private readonly state: InvitationLinkState;

  /**
   * Property id
   *
   * @description
   * Id of the link.
   *
   * @type {string}
   */
  public get id(): string {
    return this.state.id;
  }

  /**
   * Property snapshot
   *
   * @description
   * The stored link.
   *
   * @type {InvitationLinkState}
   */
  public get snapshot(): InvitationLinkState {
    return this.state;
  }
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Keeps a stored link.
   *
   * @param {InvitationLinkState} state - The stored link.
   * @constructor
   */
  private constructor(state: InvitationLinkState) {
    this.state = state;
  }
  // #endregion

  // #region Methods
  /**
   * Method issue
   *
   * @description
   * A new link of an organization with the settings of a creation, working from `now`.
   *
   * @param {string} organizationId - The organization.
   * @param {InvitationLinkSettings} settings - Role, days and domain.
   * @param {string} createdByUserId - The owner or admin who creates it.
   * @param {Date} now - When it is created.
   * @returns {InvitationLinkDraft} The link to store.
   */
  public static issue(
    organizationId: string,
    settings: InvitationLinkSettings,
    createdByUserId: string,
    now: Date,
  ): InvitationLinkDraft {
    return {
      organizationId,
      role: settings.role,
      validityDays: settings.validityDays,
      allowedEmailDomain: settings.allowedEmailDomain?.toLowerCase() ?? null,
      createdByUserId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + settings.validityDays * DAY_MS),
    };
  }

  /**
   * Method restore
   *
   * @description
   * Rebuilds a stored link.
   *
   * @param {InvitationLinkState} state - The stored link.
   * @returns {InvitationLink} The link.
   */
  public static restore(state: InvitationLinkState): InvitationLink {
    return new InvitationLink(state);
  }

  /**
   * Method regenerate
   *
   * @description
   * The link that replaces this one on "Régénérer": the same role, domain and number of days,
   * which start again from `now`.
   *
   * @param {string} actorUserId - The owner or admin who regenerates it.
   * @param {Date} now - When it is regenerated.
   * @returns {InvitationLinkDraft} The link to store.
   */
  public regenerate(actorUserId: string, now: Date): InvitationLinkDraft {
    return InvitationLink.issue(this.state.organizationId, this.state, actorUserId, now);
  }

  /**
   * Method statusAt
   *
   * @description
   * `active` while it works, `expired` from `expiresAt` on.
   *
   * @param {Date} now - The instant of the read.
   * @returns {'active' | 'expired'} The status.
   */
  public statusAt(now: Date): 'active' | 'expired' {
    return now.getTime() < this.state.expiresAt.getTime() ? 'active' : 'expired';
  }

  /**
   * Method assertWorksAt
   *
   * @description
   * Refuses a link whose days are over.
   *
   * @param {Date} now - The instant of the use.
   * @returns {void} Nothing.
   * @throws {InvitationLinkExpiredError} Once expired.
   */
  public assertWorksAt(now: Date): void {
    if (this.statusAt(now) === 'expired') {
      throw new InvitationLinkExpiredError(this.state.expiresAt);
    }
  }

  /**
   * Method assertAdmits
   *
   * @description
   * Refuses a person whose verified address is not at the domain the link is kept to, compared
   * without regard to case, subdomains excluded; a link kept to no domain admits anybody.
   *
   * @param {EmailAddress | null} verifiedEmail - The current verified address, or `null`.
   * @returns {void} Nothing.
   * @throws {InvitationLinkDomainMismatchError} When the address is elsewhere or missing.
   */
  public assertAdmits(verifiedEmail: EmailAddress | null): void {
    const domain: string | null = this.state.allowedEmailDomain;
    if (domain === null) {
      return;
    }
    const at: number = verifiedEmail?.value.lastIndexOf('@') ?? -1;
    const emailDomain: string | null =
      verifiedEmail === null || at < 0 ? null : verifiedEmail.value.slice(at + 1).toLowerCase();
    if (emailDomain !== domain.toLowerCase()) {
      throw new InvitationLinkDomainMismatchError(domain);
    }
  }
  // #endregion
}
