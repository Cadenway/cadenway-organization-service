import { describe, expect, it } from 'vitest';

import type { MemberView } from '../../../../application/projections/members/member-view.projection.js';
import { toMemberResponse } from './member-response.mapper.js';

/** Hugo Dubois of Atelier Nord, as the owner reads him. */
const hugo: MemberView = {
  id: '019a5f3d-1a2b-7c3d-8e4f-5a6b7c8d9e41',
  userId: '019a5f3c-9e1f-7b2a-8c3d-4e5f6a7b8c31',
  name: 'Hugo Dubois',
  email: 'hugo.dubois@ateliernord.fr',
  role: 'member',
  joinedAt: new Date('2026-03-03T09:40:00Z'),
  version: 2,
  twoStepVerificationEnabled: false,
  lastActiveAt: new Date('2026-11-24T08:10:00Z'),
};

describe('toMemberResponse', () => {
  it('answers the last activity and the two-step flag kept for the actor', () => {
    expect(toMemberResponse(hugo)).toMatchObject({
      twoStepVerificationEnabled: false,
      lastActiveAt: '2026-11-24T08:10:00.000Z',
      version: 2,
    });
  });

  it('answers null while no activity is recorded', () => {
    expect(toMemberResponse({ ...hugo, lastActiveAt: null })).toHaveProperty('lastActiveAt', null);
  });

  it('leaves both fields out when the actor may not see them', () => {
    const body = toMemberResponse({
      ...hugo,
      twoStepVerificationEnabled: null,
      lastActiveAt: undefined,
    });

    expect(body).not.toHaveProperty('lastActiveAt');
    expect(body).not.toHaveProperty('twoStepVerificationEnabled');
  });
});
