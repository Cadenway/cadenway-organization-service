import { KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS } from '../../models/invitations/admission-pacing.model.js';
import type { AdmissionPacing } from '../../models/invitations/admission-pacing.model.js';

/**
 * Constant SYSTEM_ADMISSION_PACING
 *
 * @description
 * The pacing of the service between two attempts at the admission lock of a keyed write (a keyed
 * invitation batch, a keyed creation of an organization): the timers and the random numbers of the
 * runtime, within `KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS` of planned pauses.
 *
 * @type {AdmissionPacing}
 */
export const SYSTEM_ADMISSION_PACING: AdmissionPacing = {
  waitMs: KEYED_INVITATION_BATCH_ADMISSION_WAIT_MS,
  pause: (milliseconds: number): Promise<void> =>
    new Promise((resolve: () => void) => {
      setTimeout(resolve, milliseconds);
    }),
  jitter: (): number => Math.random(),
};

/**
 * Function admissionPauseOf
 *
 * @description
 * The pause before the next attempt at an admission lock: exponential from 25 ms, capped at
 * 200 ms, drawn in its upper half so that concurrent requests spread out.
 *
 * @param {number} attempt - The attempt that just failed, from `1`.
 * @param {number} jitter - A number in [0, 1).
 * @returns {number} The pause, in milliseconds.
 */
export function admissionPauseOf(attempt: number, jitter: number): number {
  const ceiling: number = Math.min(25 * 2 ** (attempt - 1), 200);
  return ceiling / 2 + (jitter * ceiling) / 2;
}
