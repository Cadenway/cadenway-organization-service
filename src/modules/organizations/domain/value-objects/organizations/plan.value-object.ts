/**
 * Type Plan
 *
 * @description
 * Plan of an organization: `free` ("Free"), `team` ("Team") or `enterprise` ("Enterprise").
 * Read-only and always `free` until billing exists (P5 of the plan).
 *
 * @type {'free' | 'team' | 'enterprise'}
 */
export type Plan = 'free' | 'team' | 'enterprise';

/**
 * Constant INITIAL_PLAN
 *
 * @description
 * Plan of every organization at its creation ("Free plan to start with").
 *
 * @type {Plan}
 */
export const INITIAL_PLAN: Plan = 'free';
