import type { KeyedCreationAnswer } from '../../../../models/organizations/keyed-creation-answer.model.js';

/**
 * Interface CreateOrganizationKeyedOutput
 *
 * @description
 * What a keyed creation answers once its key was looked up, with the `Idempotency-Key-Status` the
 * answer carries (`KeyedCreationStatus` of the contract): `recorded` on a `201` that created the
 * organization, `replayed` on an answer replayed from the record of the key (a `201` or a final
 * refusal), `refused` on any refusal given now, recorded (a final refusal of the creation) or not
 * (`idempotency.key-reused`, `idempotency.key-expired`, `idempotency.request-in-progress`,
 * `organization.keyed-creation-limit-reached`).
 */
export interface CreateOrganizationKeyedOutput {
  // #region Properties
  /**
   * Property keyStatus
   *
   * @description
   * The `Idempotency-Key-Status` of the answer.
   *
   * @type {'recorded' | 'replayed' | 'refused'}
   * @readonly
   */
  readonly keyStatus: 'recorded' | 'replayed' | 'refused';

  /**
   * Property answer
   *
   * @description
   * The organization created, now or by the original request, or the refusal.
   *
   * @type {KeyedCreationAnswer}
   * @readonly
   */
  readonly answer: KeyedCreationAnswer;
  // #endregion
}
