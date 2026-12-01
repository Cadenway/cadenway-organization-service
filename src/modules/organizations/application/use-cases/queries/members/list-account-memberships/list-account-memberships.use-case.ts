import type { AccountMembershipsReader } from '../../../../ports/outbound/persistence/members/account-memberships-reader.port.js';
import type { ListAccountMembershipsInput } from './list-account-memberships.input.js';
import type { ListAccountMembershipsOutput } from './list-account-memberships.output.js';

/**
 * Lists the active memberships of one account across organizations, for realtime-gateway to relay
 * a change of its status message to each organization. A read across organizations filtered on
 * the account: one read-only system snapshot per page, a bounded exception of `MODULE.md`.
 */
export class ListAccountMemberships {
  // #region Constructor
  /** Binds the system snapshot reader. */
  public constructor(private readonly reader: AccountMembershipsReader) {}
  // #endregion

  // #region Methods
  /** Reads one lookahead row to tell whether another page follows; an unknown account is empty. */
  public async execute(input: ListAccountMembershipsInput): Promise<ListAccountMembershipsOutput> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) {
      throw new RangeError('The account membership page size must be 1 to 100.');
    }
    const rows = await this.reader.read(input.userId, input.after?.key ?? null, input.limit + 1);
    const items = rows.slice(0, input.limit);
    const last = items.at(-1);
    return {
      items,
      next:
        rows.length > input.limit && last !== undefined
          ? { key: last.organizationId, id: last.memberId }
          : null,
    };
  }
  // #endregion
}
