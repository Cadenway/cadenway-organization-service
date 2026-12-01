import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, smallint, timestamp } from 'drizzle-orm/pg-core';

/**
 * Constant ownershipTransferRollouts
 *
 * @description
 * Table `ownership_transfer_rollouts`: one row, always `id` 1, inserted by its migration, that
 * remembers whether the replicas of this service last started with the transfer routes on
 * (`enabled`). A replica that starts with them on while the row says off closes every pending
 * transfer first, since a release without them, or with them off, may have changed members
 * without cancelling the transfers proposed to them. It belongs to no organization: no policy.
 */
export const ownershipTransferRollouts = pgTable(
  'ownership_transfer_rollouts',
  {
    id: smallint('id').primaryKey().default(1),
    enabled: boolean('enabled').notNull().default(false),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('ownership_transfer_rollouts_single_row_check', sql`${table.id} = 1`)],
);
