import { InvalidOrganizationCreationKeyError } from '../../errors/organizations/invalid-organization-creation-key.error.js';

/**
 * Constant UUID_V7
 *
 * @description
 * A UUIDv7 of RFC 9562, as the `OrganizationCreationIdempotencyKey` parameter of
 * `openapi/internal/organization-service.yaml` declares it: version `7`, variant `10`.
 *
 * @type {RegExp}
 */
const UUID_V7: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/**
 * Class OrganizationCreationKey
 *
 * @description
 * The `Idempotency-Key` of a keyed creation of an organization: a UUIDv7 whose first 48 bits are
 * the Unix time in milliseconds at which the client generated it (`createOrganizationKeyedInternal`
 * in `openapi/internal/organization-service.yaml`). Keys that differ only in the case of their
 * hexadecimal digits are the same key.
 */
export class OrganizationCreationKey {
  // #region Properties
  /**
   * Property value
   *
   * @description
   * The key, lowercased.
   *
   * @type {string}
   * @readonly
   */
  public readonly value: string;

  /**
   * Property issuedAt
   *
   * @description
   * The instant the key carries, `T` of the retry window.
   *
   * @type {Date}
   * @readonly
   */
  public readonly issuedAt: Date;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Keeps a checked key.
   *
   * @param {string} value - The key, lowercased.
   * @param {Date} issuedAt - The instant it carries.
   * @constructor
   */
  private constructor(value: string, issuedAt: Date) {
    this.value = value;
    this.issuedAt = issuedAt;
  }
  // #endregion

  // #region Methods
  /**
   * Method parse
   *
   * @description
   * Reads a key as received.
   *
   * @param {string} raw - The header.
   * @returns {OrganizationCreationKey} The key.
   * @throws {InvalidOrganizationCreationKeyError} When it is not a UUIDv7.
   */
  public static parse(raw: string): OrganizationCreationKey {
    if (!UUID_V7.test(raw)) {
      throw new InvalidOrganizationCreationKeyError();
    }
    const value: string = raw.toLowerCase();
    const milliseconds: number = Number.parseInt(value.replaceAll('-', '').slice(0, 12), 16);
    return new OrganizationCreationKey(value, new Date(milliseconds));
  }
  // #endregion
}
