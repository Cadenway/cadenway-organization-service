import { describe, expect, it } from 'vitest';

import { compareInstants, isAuditCursorKey, toExactInstant } from './audit-instant.validation.js';
import type { ExactInstant } from './audit-instant.validation.js';

/** A bound the spec knows to be supported. */
function bound(value: string): ExactInstant {
  const instant: ExactInstant | null = toExactInstant(value);
  if (instant === null) throw new Error(`Unsupported bound ${value}.`);
  return instant;
}

describe('exact instants of the audit log', () => {
  it('keeps every microsecond a Date would round away, in UTC', () => {
    expect(bound('2026-11-07T18:03:00.000123Z').iso).toBe('2026-11-07T18:03:00.000123Z');
    expect(bound('2026-11-07T19:03:00.5+01:00').iso).toBe('2026-11-07T18:03:00.500000Z');
    expect(bound('2026-11-07T18:03:00Z').iso).toBe('2026-11-07T18:03:00.000000Z');
  });

  it('rounds a bound with more digits up to the next microsecond for the database', () => {
    // An entry at .000001 is at or after .0000014 never, and before .0000014 always: both hold
    // against .000002.
    expect(bound('2026-11-07T18:03:00.0000014Z').iso).toBe('2026-11-07T18:03:00.000002Z');
    expect(bound('2026-11-07T18:03:00.9999991Z').iso).toBe('2026-11-07T18:03:01.000000Z');
    expect(bound('2026-11-07T18:03:00.0000010Z').iso).toBe('2026-11-07T18:03:00.000001Z');
  });

  it('compares the bounds as sent, every digit included', () => {
    expect(
      compareInstants(bound('2026-11-07T18:03:00.0000014Z'), bound('2026-11-07T18:03:00.0000016Z')),
    ).toBeLessThan(0);
    expect(
      compareInstants(bound('2026-11-07T18:03:00.0000016Z'), bound('2026-11-07T18:03:00.0000014Z')),
    ).toBeGreaterThan(0);
    expect(
      compareInstants(bound('2026-11-07T18:03:00.5Z'), bound('2026-11-07T19:03:00.500+01:00')),
    ).toBe(0);
  });

  it('keeps the year as written and refuses one outside 0001 to 9999 in UTC', () => {
    expect(bound('0001-01-01T00:00:00Z').iso).toBe('0001-01-01T00:00:00.000000Z');
    expect(bound('0099-06-01T12:00:00Z').iso).toBe('0099-06-01T12:00:00.000000Z');
    expect(
      compareInstants(bound('0001-01-01T00:00:00Z'), bound('1800-01-01T00:00:00Z')),
    ).toBeLessThan(0);
    expect(toExactInstant('9999-12-31T23:30:00-01:00')).toBeNull();
    expect(toExactInstant('0000-06-01T00:00:00Z')).toBeNull();
  });

  it('accepts as cursor key only a real instant of a page, with its six fractional digits', () => {
    expect(isAuditCursorKey('2026-11-07T18:03:00.000123Z')).toBe(true);
    expect(isAuditCursorKey('2028-02-29T23:59:59.999999Z')).toBe(true);
    expect(isAuditCursorKey('0001-01-01T00:00:00.000000Z')).toBe(true);
    // Date.parse would roll these over or read them as another instant.
    expect(isAuditCursorKey('2026-02-30T18:03:00.000000Z')).toBe(false);
    expect(isAuditCursorKey('2027-02-29T18:03:00.000000Z')).toBe(false);
    expect(isAuditCursorKey('2026-11-07T24:00:00.000000Z')).toBe(false);
    expect(isAuditCursorKey('0000-01-01T00:00:00.000000Z')).toBe(false);
    expect(isAuditCursorKey('2026-11-07T18:03:00.123Z')).toBe(false);
    expect(isAuditCursorKey('2026-11-07T18:03:00.000123+01:00')).toBe(false);
  });
});
