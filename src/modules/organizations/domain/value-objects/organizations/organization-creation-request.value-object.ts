import type { EmailAddress } from '../email/email-address.value-object.js';

/**
 * Interface OrganizationCreationForm
 *
 * @description
 * The fields of a creation form that decide its equivalence.
 */
interface OrganizationCreationForm {
  // #region Properties
  /** The name, as typed. */
  readonly name: string;

  /** The address given, or `null` to derive it. */
  readonly slug: string | null;

  /** The size of the team. */
  readonly teamSize: string;

  /** The primary use. */
  readonly primaryUse: string;

  /** The distinct addresses to invite, in order (`distinctAddresses`). */
  readonly addresses: readonly EmailAddress[];
  // #endregion
}

/**
 * Class OrganizationCreationRequest
 *
 * @description
 * What a creation form asks for, the equivalence the `Idempotency-Key` of
 * `createOrganizationKeyedInternal` replays on (`openapi/internal/organization-service.yaml`): two
 * bodies are equivalent when they carry the same name, address, team size and primary use, as
 * validated (a default the contract fills in equals the same value sent), and the same distinct
 * invited addresses, compared without regard to case or surrounding spaces, in the same order. A
 * repeated address or a change of its case is the same creation, since the creation answers each
 * distinct address once in its order; anything else is another body.
 */
export class OrganizationCreationRequest {
  // #region Properties
  /**
   * Property canonical
   *
   * @description
   * The canonical form, one string per equivalence class, as a JSON array. Persistence keeps a
   * digest of it, never the string itself.
   *
   * @type {string}
   * @readonly
   */
  public readonly canonical: string;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Keeps the canonical form.
   *
   * @param {string} canonical - The canonical form.
   * @constructor
   */
  private constructor(canonical: string) {
    this.canonical = canonical;
  }
  // #endregion

  // #region Methods
  /**
   * Method of
   *
   * @description
   * The request of a creation form.
   *
   * @param {OrganizationCreationForm} form - The validated fields and the distinct addresses.
   * @returns {OrganizationCreationRequest} The request.
   */
  public static of(form: OrganizationCreationForm): OrganizationCreationRequest {
    return new OrganizationCreationRequest(
      JSON.stringify([
        form.name,
        form.slug,
        form.teamSize,
        form.primaryUse,
        form.addresses.map((address: EmailAddress): string => address.value),
      ]),
    );
  }

  /**
   * Method equals
   *
   * @description
   * Whether two creation forms are equivalent.
   *
   * @param {OrganizationCreationRequest} other - The other form.
   * @returns {boolean} `true` when equivalent.
   */
  public equals(other: OrganizationCreationRequest): boolean {
    return this.canonical === other.canonical;
  }
  // #endregion
}
