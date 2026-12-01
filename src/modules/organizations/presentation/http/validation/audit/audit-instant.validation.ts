/** `YYYY-MM-DDTHH:MM:SS[.fraction](Z|±HH:MM)`, the `date-time` the generated validators accept. */
const INSTANT: RegExp =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/u;

/** One second in microseconds. */
const SECOND: bigint = 1_000_000n;

/** An instant to the microsecond, the resolution of `timestamptz`. */
export interface ExactInstant {
  // #region Properties
  /** The instant in UTC with six fractional digits (`2026-11-07T18:03:00.000001Z`). */
  readonly iso: string;

  /** Microseconds since the Unix epoch. */
  readonly micros: bigint;
  // #endregion
}

/**
 * Reads a `date-time` the query validator accepted to the microsecond, the resolution PostgreSQL
 * stores, without the millisecond rounding of a `Date`: a period bound or a cursor of the audit log
 * keeps every digit the database compares. Digits beyond the sixth round to the nearest
 * microsecond, as PostgreSQL does for most inputs; a half rounds up.
 *
 * @param {string} value - An instant the generated validator accepted.
 * @returns {ExactInstant} The same instant, canonical and in microseconds.
 * @throws {Error} For a value the validator would have refused.
 */
export function toExactInstant(value: string): ExactInstant {
  const parts: RegExpExecArray | null = INSTANT.exec(value);
  if (parts === null) {
    throw new Error('Expected a date-time the query validator accepted.');
  }
  const [, year, month, day, hour, minute, second, fraction, sign, offsetHours, offsetMinutes] =
    parts;
  const wholeMs: number = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  const offsetMs: number =
    sign === undefined
      ? 0
      : (sign === '-' ? -1 : 1) * (Number(offsetHours) * 60 + Number(offsetMinutes)) * 60_000;
  const digits: string = (fraction ?? '').padEnd(7, '0');
  const roundUp: bigint = Number(digits.charAt(6)) >= 5 ? 1n : 0n;
  const micros: bigint = BigInt(wholeMs - offsetMs) * 1_000n + BigInt(digits.slice(0, 6)) + roundUp;
  return { iso: isoOfMicros(micros), micros };
}

/**
 * The UTC ISO 8601 form of an instant in microseconds, always with six fractional digits.
 *
 * @param {bigint} micros - Microseconds since the Unix epoch.
 * @returns {string} The instant.
 */
function isoOfMicros(micros: bigint): string {
  const remainder: bigint = ((micros % SECOND) + SECOND) % SECOND;
  const seconds: bigint = (micros - remainder) / SECOND;
  const whole: string = new Date(Number(seconds) * 1000).toISOString().slice(0, 19);
  return `${whole}.${remainder.toString().padStart(6, '0')}Z`;
}
