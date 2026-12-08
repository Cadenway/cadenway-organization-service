import { describe, expect, it } from 'vitest';

import type { KeyedCreationAnswer } from '../../../../../application/models/organizations/keyed-creation-answer.model.js';
import { fromStoredAnswer, toStoredAnswer } from './keyed-creation-answer.mapper.js';

describe('keyed creation answer mapper', () => {
  it('reads back a recorded creation unchanged, its creation instant as a date', () => {
    const answer: KeyedCreationAnswer = {
      kind: 'created',
      created: {
        organization: {
          id: '019a5f3c-7b1e-7d2a-8c3d-4e5f6a7b8c01',
          name: 'Atelier Nord',
          slug: 'atelier-nord',
          description: null,
          website: null,
          logoId: null,
          defaultLanguage: 'fr',
          plan: 'free',
          memberCount: 1,
          role: 'owner',
          createdAt: new Date('2026-12-08T09:00:00Z'),
          version: 1,
        },
        invitations: [
          {
            email: 'ines.robert@ateliernord.fr',
            outcome: 'invited',
            invitationId: '019a5f3c-7b1e-7d2a-8c3d-4e5f6a7b8c02',
          },
        ],
      },
    };

    expect(fromStoredAnswer(toStoredAnswer(answer))).toEqual(answer);
  });

  it('reads back a recorded daily limit with its next available instant as a date', () => {
    const answer: KeyedCreationAnswer = {
      kind: 'refused',
      refusal: {
        reason: 'invitation-daily-limit-reached',
        remaining: 3,
        nextAvailableAt: new Date('2026-12-09T08:12:00Z'),
      },
    };

    expect(fromStoredAnswer(toStoredAnswer(answer))).toEqual(answer);
  });

  it('reads back a recorded taken address unchanged', () => {
    const answer: KeyedCreationAnswer = {
      kind: 'refused',
      refusal: { reason: 'slug-taken', slug: 'atelier-nord' },
    };

    expect(fromStoredAnswer(toStoredAnswer(answer))).toEqual(answer);
  });
});
