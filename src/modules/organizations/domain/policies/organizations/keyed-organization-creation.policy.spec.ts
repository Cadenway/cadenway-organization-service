import { describe, expect, it } from 'vitest';

import { InvalidOrganizationCreationKeyError } from '../../errors/organizations/invalid-organization-creation-key.error.js';
import { OrganizationCreationKeyExpiredError } from '../../errors/organizations/organization-creation-key-expired.error.js';
import { OrganizationKeyedCreationLimitReachedError } from '../../errors/organizations/organization-keyed-creation-limit-reached.error.js';
import { EmailAddress } from '../../value-objects/email/email-address.value-object.js';
import { OrganizationCreationKey } from '../../value-objects/organizations/organization-creation-key.value-object.js';
import { OrganizationCreationRequest } from '../../value-objects/organizations/organization-creation-request.value-object.js';
import {
  assertKeyedOrganizationCreationAvailable,
  keyedOrganizationCreationStoredToRead,
} from './keyed-organization-creation-budget.policy.js';
import {
  assertOrganizationCreationKeyWithinWindow,
  ORGANIZATION_CREATION_KEY_MAX_AGE_MS,
  ORGANIZATION_CREATION_KEY_MAX_LEAD_MS,
} from './keyed-organization-creation.policy.js';

/** When the request arrives: 8 December 2026, 10:00 in Paris. */
const NOW: Date = new Date('2026-12-08T09:00:00Z');

/**
 * A UUIDv7 carrying an instant, as a client generates one.
 *
 * @param instant - The instant of the key.
 * @returns The key.
 */
function keyAt(instant: Date): string {
  const hex: string = instant.getTime().toString(16).padStart(12, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-7a3c-9e1f-4b5d6a7c8e90`;
}

/**
 * The refusal of the retry window for a key issued at an offset from `NOW`, or `null`.
 *
 * @param offsetMs - How far after `NOW` the key was issued (negative: before).
 * @returns The error thrown, or `null` when the key is accepted.
 */
function windowRefusal(offsetMs: number): unknown {
  const key: OrganizationCreationKey = OrganizationCreationKey.parse(
    keyAt(new Date(NOW.getTime() + offsetMs)),
  );
  try {
    assertOrganizationCreationKeyWithinWindow(key, NOW);
    return null;
  } catch (error) {
    return error;
  }
}

describe('OrganizationCreationKey', () => {
  it('reads the instant of a UUIDv7 and lowercases it', () => {
    const key: OrganizationCreationKey = OrganizationCreationKey.parse(keyAt(NOW).toUpperCase());

    expect(key.issuedAt).toEqual(NOW);
    expect(key.value).toBe(keyAt(NOW));
  });

  it.each([
    ['a UUIDv4', '0193b4f2-1c3a-4a3c-9e1f-4b5d6a7c8e90'],
    ['a wrong variant', '0193b4f2-1c3a-7a3c-0e1f-4b5d6a7c8e90'],
    ['free text', 'atelier-nord-creation'],
    ['an empty key', ''],
  ])('refuses %s', (_: string, raw: string) => {
    expect(() => OrganizationCreationKey.parse(raw)).toThrow(InvalidOrganizationCreationKeyError);
  });
});

describe('assertOrganizationCreationKeyWithinWindow', () => {
  it('accepts a key issued exactly one hour before the request, or exactly five minutes after', () => {
    expect(windowRefusal(-ORGANIZATION_CREATION_KEY_MAX_AGE_MS)).toBeNull();
    expect(windowRefusal(ORGANIZATION_CREATION_KEY_MAX_LEAD_MS)).toBeNull();
    expect(windowRefusal(0)).toBeNull();
  });

  it('refuses a key issued more than one hour before the request, or more than five minutes after', () => {
    expect(windowRefusal(-ORGANIZATION_CREATION_KEY_MAX_AGE_MS - 1)).toBeInstanceOf(
      OrganizationCreationKeyExpiredError,
    );
    expect(windowRefusal(ORGANIZATION_CREATION_KEY_MAX_LEAD_MS + 1)).toBeInstanceOf(
      OrganizationCreationKeyExpiredError,
    );
  });
});

describe('OrganizationCreationRequest', () => {
  const form = {
    name: 'Atelier Nord',
    slug: null,
    teamSize: '6-20',
    primaryUse: 'product-engineering',
    addresses: [EmailAddress.parse('ines.robert@ateliernord.fr')],
  };

  it('holds the same fingerprint for the same form', () => {
    expect(OrganizationCreationRequest.of(form).equals(OrganizationCreationRequest.of(form))).toBe(
      true,
    );
  });

  it('holds another fingerprint once any field changes', () => {
    const base: OrganizationCreationRequest = OrganizationCreationRequest.of(form);

    expect(base.equals(OrganizationCreationRequest.of({ ...form, name: 'Atelier Sud' }))).toBe(
      false,
    );
    expect(base.equals(OrganizationCreationRequest.of({ ...form, slug: 'atelier-nord' }))).toBe(
      false,
    );
    expect(base.equals(OrganizationCreationRequest.of({ ...form, addresses: [] }))).toBe(false);
  });
});

describe('assertKeyedOrganizationCreationAvailable', () => {
  /** One minute, in milliseconds. */
  const MINUTE: number = 60_000;

  it('admits a key while the user holds fewer creations than the budget', () => {
    expect(() => {
      assertKeyedOrganizationCreationAvailable(3, {
        running: 1,
        newestStoredExpiries: [new Date(NOW.getTime() + MINUTE)],
        readAt: NOW,
      });
    }).not.toThrow();
  });

  it('announces the expiry that frees the first place when records fill the budget', () => {
    const expiries: Date[] = [1, 2, 3].map((minutes: number) => {
      return new Date(NOW.getTime() + minutes * MINUTE);
    });

    expect(() => {
      assertKeyedOrganizationCreationAvailable(3, {
        running: 0,
        newestStoredExpiries: expiries,
        readAt: NOW,
      });
    }).toThrow(
      expect.objectContaining({
        nextAvailableAt: new Date(NOW.getTime() + MINUTE),
      }) as Error,
    );
  });

  it('announces the end of a lease when running creations alone fill the budget', () => {
    let refusal: unknown = null;
    try {
      assertKeyedOrganizationCreationAvailable(2, {
        running: 2,
        newestStoredExpiries: [],
        readAt: NOW,
      });
    } catch (error) {
      refusal = error;
    }

    expect(refusal).toBeInstanceOf(OrganizationKeyedCreationLimitReachedError);
    expect((refusal as OrganizationKeyedCreationLimitReachedError).nextAvailableAt).toEqual(
      new Date(NOW.getTime() + 30_000),
    );
    expect(keyedOrganizationCreationStoredToRead(2, 2)).toBe(0);
  });
});
