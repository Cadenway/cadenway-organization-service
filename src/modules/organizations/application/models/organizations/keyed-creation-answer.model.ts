import type { Refusal } from '../refusals/refusal.model.js';
import type { FoundedOrganization } from './founded-organization.model.js';

/**
 * Type KeyedCreationAnswer
 *
 * @description
 * The final answer of a keyed creation, recorded under the user and the key and replayed as it was
 * given: the organization it created (`201`), or a final refusal of the creation
 * (`404 user.not-synchronized`, `409 organization.slug-taken`, `422 organization.slug-invalid` or
 * `organization.slug-reserved`, `429 invitation.daily-limit-reached`), which the presentation
 * answers with the same status and body each time.
 *
 * @type {object}
 */
export type KeyedCreationAnswer =
  | { readonly kind: 'created'; readonly created: FoundedOrganization }
  | { readonly kind: 'refused'; readonly refusal: Refusal };
