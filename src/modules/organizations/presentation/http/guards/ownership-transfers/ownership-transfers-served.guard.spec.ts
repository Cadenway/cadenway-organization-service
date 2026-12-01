import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { CheckOwnershipTransfersServed } from '../../../../application/use-cases/queries/ownership-transfers/check-ownership-transfers-served/check-ownership-transfers-served.use-case.js';
import { OwnershipTransfersServedGuard } from './ownership-transfers-served.guard.js';

describe('the ownership transfers served guard', () => {
  it('lets the routes through once the transfers are enabled', () => {
    expect(
      new OwnershipTransfersServedGuard(new CheckOwnershipTransfersServed(true)).canActivate(),
    ).toBe(true);
  });

  it('answers the 404 of a route the release does not serve while they are off', () => {
    expect(() =>
      new OwnershipTransfersServedGuard(new CheckOwnershipTransfersServed(false)).canActivate(),
    ).toThrow(NotFoundException);
  });
});
