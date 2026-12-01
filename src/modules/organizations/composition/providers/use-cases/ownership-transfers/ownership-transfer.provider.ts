import { CONFIG } from '@cadenway/nest-common';
import type { FactoryProvider } from '@nestjs/common';

import type { AppConfig } from '../../../../../../config/app-config.js';
import type { Clock } from '../../../../application/ports/outbound/time/organizations/clock.port.js';
import type { OrganizationsUnitOfWork } from '../../../../application/ports/outbound/transactions/organizations/organizations-unit-of-work.port.js';
import { AcceptOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/accept-ownership-transfer/accept-ownership-transfer.use-case.js';
import { ApplyOwnershipTransferRollout } from '../../../../application/use-cases/commands/ownership-transfers/apply-ownership-transfer-rollout/apply-ownership-transfer-rollout.use-case.js';
import { CancelOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/cancel-ownership-transfer/cancel-ownership-transfer.use-case.js';
import { DeclineOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/decline-ownership-transfer/decline-ownership-transfer.use-case.js';
import { RequestOwnershipTransfer } from '../../../../application/use-cases/commands/ownership-transfers/request-ownership-transfer/request-ownership-transfer.use-case.js';
import { CheckOwnershipTransfersServed } from '../../../../application/use-cases/queries/ownership-transfers/check-ownership-transfers-served/check-ownership-transfers-served.use-case.js';
import { GetOwnershipTransfer } from '../../../../application/use-cases/queries/ownership-transfers/get-ownership-transfer/get-ownership-transfer.use-case.js';
import { ListReceivedOwnershipTransfers } from '../../../../application/use-cases/queries/ownership-transfers/list-received-ownership-transfers/list-received-ownership-transfers.use-case.js';
import { CLOCK } from '../../../tokens/organizations/clock.token.js';
import { UNIT_OF_WORK } from '../../../tokens/organizations/unit-of-work.token.js';

/**
 * Constant ownershipTransferProviders
 *
 * @description
 * The use cases of the transfer of ownership and the rollout switch of its routes,
 * `OWNERSHIP_TRANSFERS_ENABLED`.
 *
 * @type {readonly FactoryProvider[]}
 */
export const ownershipTransferProviders: readonly FactoryProvider[] = [
  {
    provide: ApplyOwnershipTransferRollout,
    inject: [UNIT_OF_WORK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork): ApplyOwnershipTransferRollout =>
      new ApplyOwnershipTransferRollout(unitOfWork),
  },
  {
    // The switch is applied to the rollout row before the routes it gates can be served: a
    // replica that turns them on closes the offers a release without them may have left valid.
    provide: CheckOwnershipTransfersServed,
    inject: [CONFIG, ApplyOwnershipTransferRollout],
    useFactory: async (
      config: AppConfig,
      rollout: ApplyOwnershipTransferRollout,
    ): Promise<CheckOwnershipTransfersServed> => {
      await rollout.execute(config.OWNERSHIP_TRANSFERS_ENABLED);
      return new CheckOwnershipTransfersServed(config.OWNERSHIP_TRANSFERS_ENABLED);
    },
  },
  {
    provide: GetOwnershipTransfer,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): GetOwnershipTransfer =>
      new GetOwnershipTransfer(unitOfWork, clock),
  },
  {
    provide: RequestOwnershipTransfer,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): RequestOwnershipTransfer =>
      new RequestOwnershipTransfer(unitOfWork, clock),
  },
  {
    provide: CancelOwnershipTransfer,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): CancelOwnershipTransfer =>
      new CancelOwnershipTransfer(unitOfWork, clock),
  },
  {
    provide: ListReceivedOwnershipTransfers,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (
      unitOfWork: OrganizationsUnitOfWork,
      clock: Clock,
    ): ListReceivedOwnershipTransfers => new ListReceivedOwnershipTransfers(unitOfWork, clock),
  },
  {
    provide: AcceptOwnershipTransfer,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): AcceptOwnershipTransfer =>
      new AcceptOwnershipTransfer(unitOfWork, clock),
  },
  {
    provide: DeclineOwnershipTransfer,
    inject: [UNIT_OF_WORK, CLOCK],
    useFactory: (unitOfWork: OrganizationsUnitOfWork, clock: Clock): DeclineOwnershipTransfer =>
      new DeclineOwnershipTransfer(unitOfWork, clock),
  },
];
