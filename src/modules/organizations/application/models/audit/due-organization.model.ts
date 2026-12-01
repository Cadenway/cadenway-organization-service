import type { AppliedPlan } from './applied-plan.model.js';

/** An organization the audit purge has work for. */
export interface DueOrganization {
  // #region Properties
  /** The organization. */
  readonly organizationId: string;

  /** The plan applied to it when the window was read. */
  readonly applied: AppliedPlan;

  /**
   * Whether it holds an entry between the shortest and the longest retention, which only a plan
   * other than `enterprise` lets the purge delete.
   */
  readonly needsPlan: boolean;

  /** Whether it holds an entry older than the longest retention, deleted whatever the plan. */
  readonly pastLongest: boolean;
  // #endregion
}
