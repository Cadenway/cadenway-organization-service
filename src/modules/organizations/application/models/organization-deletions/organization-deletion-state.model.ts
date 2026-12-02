/** A known deletion state and its sequence. */
export type OrganizationDeletionStateModel =
  | {
      readonly organizationId: string;
      readonly status: 'active';
      readonly deletionSequence: number;
      readonly pendingDeletion: null;
    }
  | {
      readonly organizationId: string;
      readonly status: 'pending-deletion';
      readonly deletionSequence: number;
      readonly pendingDeletion: { readonly deletionId: string; readonly deleteAt: Date };
    }
  | {
      readonly organizationId: string;
      readonly status: 'deleted';
      readonly deletionSequence: number | null;
      readonly pendingDeletion: null;
    };
