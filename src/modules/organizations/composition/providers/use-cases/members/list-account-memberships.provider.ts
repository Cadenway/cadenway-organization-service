import { SystemTransactionRunner } from '@cadenway/nest-common/database';
import type { FactoryProvider } from '@nestjs/common';

import { ListAccountMemberships } from '../../../../application/use-cases/queries/members/list-account-memberships/list-account-memberships.use-case.js';
import { DrizzleAccountMembershipsReader } from '../../../../infrastructure/persistence/drizzle/repositories/members/drizzle-account-memberships.repository.js';

/** Binds the memberships of an account to the read-only system reader. */
export const listAccountMembershipsProvider: FactoryProvider<ListAccountMemberships> = {
  provide: ListAccountMemberships,
  inject: [SystemTransactionRunner],
  useFactory: (runner: SystemTransactionRunner): ListAccountMemberships =>
    new ListAccountMemberships(new DrizzleAccountMembershipsReader(runner)),
};
