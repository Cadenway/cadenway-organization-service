import { DomainError } from '../organizations/domain.error.js';
import type { OrganizationLifecycle } from '../../value-objects/organizations/organization-lifecycle.value-object.js';

/**
 * Class OrganizationLifecycleError
 *
 * @description
 * A deletion transition the organization cannot take from where it stands: a scheduling of an
 * organization that is not `active`, a cancellation or a final deletion of one whose deletion is
 * not scheduled. The use cases check the stored deletion first, so this guards the invariant.
 */
export class OrganizationLifecycleError extends DomainError {
  // #region Properties
  /**
   * Property lifecycle
   *
   * @description
   * Where the organization stands.
   *
   * @type {OrganizationLifecycle}
   * @readonly
   */
  public readonly lifecycle: OrganizationLifecycle;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Refuses the transition.
   *
   * @param {OrganizationLifecycle} lifecycle - Where the organization stands.
   * @constructor
   */
  public constructor(lifecycle: OrganizationLifecycle) {
    super(`The organization cannot take this deletion transition while ${lifecycle}.`);
    this.lifecycle = lifecycle;
  }
  // #endregion
}
