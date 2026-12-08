import type { KeyedCreationAnswer } from '../../../../../application/models/organizations/keyed-creation-answer.model.js';
import type { Refusal } from '../../../../../application/models/refusals/refusal.model.js';
import type { OrganizationView } from '../../../../../application/projections/organizations/organization-view.projection.js';

/**
 * Constant REFUSAL_INSTANTS
 *
 * @description
 * The fields of a refusal that hold an instant, stored as ISO 8601 text and read back as `Date`:
 * `nextAvailableAt` of `invitation-daily-limit-reached`, the only recorded refusal with one, and
 * the instants of the other refusals, so a record never reads back a date as text.
 *
 * @type {readonly string[]}
 */
const REFUSAL_INSTANTS: readonly string[] = [
  'nextAvailableAt',
  'expiresAt',
  'resendAvailableAt',
  'deleteAt',
];

/**
 * Function toStoredAnswer
 *
 * @description
 * The `answer` column of a record: the final answer as JSON, its instants in ISO 8601.
 *
 * @param {KeyedCreationAnswer} answer - The final answer.
 * @returns {Readonly<Record<string, unknown>>} The JSON to store.
 */
export function toStoredAnswer(answer: KeyedCreationAnswer): Readonly<Record<string, unknown>> {
  return JSON.parse(JSON.stringify(answer)) as Readonly<Record<string, unknown>>;
}

/**
 * Function fromStoredAnswer
 *
 * @description
 * The final answer a record holds, as `toStoredAnswer` wrote it, its instants read back as `Date`:
 * the answer replays unchanged, `details.nextAvailableAt` included.
 *
 * @param {Readonly<Record<string, unknown>>} stored - The `answer` column.
 * @returns {KeyedCreationAnswer} The final answer.
 */
export function fromStoredAnswer(stored: Readonly<Record<string, unknown>>): KeyedCreationAnswer {
  if (stored.kind === 'created') {
    const created = stored.created as {
      readonly organization: Omit<OrganizationView, 'createdAt'> & { readonly createdAt: string };
      readonly invitations: Extract<
        KeyedCreationAnswer,
        { kind: 'created' }
      >['created']['invitations'];
    };
    return {
      kind: 'created',
      created: {
        organization: {
          ...created.organization,
          createdAt: new Date(created.organization.createdAt),
        },
        invitations: created.invitations,
      },
    };
  }
  const refusal: Record<string, unknown> = { ...(stored.refusal as Record<string, unknown>) };
  for (const field of REFUSAL_INSTANTS) {
    const value: unknown = refusal[field];
    if (typeof value === 'string') {
      refusal[field] = new Date(value);
    }
  }
  return { kind: 'refused', refusal: refusal as unknown as Refusal };
}
