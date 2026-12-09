/**
 * Interface OrganizationFounding
 *
 * @description
 * What the creation form gives for a new organization ("Create an organization",
 * `Organisations.dc.html`).
 */
export interface OrganizationFounding {
  // #region Properties
  /**
   * Property name
   *
   * @description
   * Name as typed.
   *
   * @type {string}
   * @readonly
   */
  readonly name: string;

  /**
   * Property slug
   *
   * @description
   * Address to use, or `null` to derive it from the name.
   *
   * @type {string | null}
   * @readonly
   */
  readonly slug: string | null;

  /**
   * Property teamSize
   *
   * @description
   * "Team size".
   *
   * @type {string}
   * @readonly
   */
  readonly teamSize: string;

  /**
   * Property primaryUse
   *
   * @description
   * "Main use".
   *
   * @type {string}
   * @readonly
   */
  readonly primaryUse: string;

  /**
   * Property ownerUserId
   *
   * @description
   * The creator, who becomes the owner.
   *
   * @type {string}
   * @readonly
   */
  readonly ownerUserId: string;
  // #endregion
}
