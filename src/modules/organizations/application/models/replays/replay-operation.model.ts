/**
 * Type ReplayOperation
 *
 * @description
 * The keyed writes that keep a replay record: a key is scoped to one of them, so a creation and a
 * regeneration of the invitation link never share a key.
 */
export type ReplayOperation =
  | 'invitation-link.create'
  | 'invitation-link.regenerate'
  | 'ownership-transfer.request'
  | 'organization-deletion.schedule';
