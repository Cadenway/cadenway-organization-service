import { pipeline } from 'node:stream/promises';

import type { AuditEntryPage } from '@cadenway/contracts/types/internal/organization-service';
import { InternalAccess, ProblemException } from '@cadenway/nest-common';
import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import type { AuditLogFilters } from '../../../../application/models/audit/audit-log-filters.model.js';
import type { PagePosition } from '../../../../application/models/pagination/page-position.model.js';
import type { ExportAuditLogOutput } from '../../../../application/use-cases/queries/audit/export-audit-log/export-audit-log.output.js';
import { ExportAuditLog } from '../../../../application/use-cases/queries/audit/export-audit-log/export-audit-log.use-case.js';
import type { ListAuditLogOutput } from '../../../../application/use-cases/queries/audit/list-audit-log/list-audit-log.output.js';
import { ListAuditLog } from '../../../../application/use-cases/queries/audit/list-audit-log/list-audit-log.use-case.js';
import { ExportAuditLogQuery } from '../../dto/input/audit/export-audit-log-query.dto.js';
import { ListAuditLogQuery } from '../../dto/input/audit/list-audit-log-query.dto.js';
import { answerRefusals } from '../../errors/organizations/organization-refusal.problem.js';
import { toAuditCsvDisposition, toAuditCsvStream } from '../../mappers/audit/audit-csv.mapper.js';
import { toAuditEntryResponse } from '../../mappers/audit/audit-entry-response.mapper.js';
import { toActorUserId, toOrganizationId } from '../../mappers/context/request-context.mapper.js';
import { toNextCursor, toPagePosition } from '../../mappers/pagination/cursor.mapper.js';
import {
  compareInstants,
  isAuditCursorKey,
  toExactInstant,
} from '../../validation/audit/audit-instant.validation.js';
import type { ExactInstant } from '../../validation/audit/audit-instant.validation.js';

/** The filters of a request, as the query validator gives them. */
interface AuditLogQueryFilters {
  // #region Properties
  /** The categories to keep. */
  readonly category?: NonNullable<AuditLogFilters['categories']> | undefined;

  /** The actor to keep. */
  readonly actorId?: string | undefined;

  /** The start of the period, inclusive. */
  readonly occurredFrom?: string | undefined;

  /** The end of the period, exclusive. */
  readonly occurredTo?: string | undefined;
  // #endregion
}

/** An account id, which the log keeps lower-cased. */
const UUID: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * `400 request.invalid` for a query parameter.
 *
 * @param {string} path - The parameter.
 * @param {string} code - The reason.
 * @param {string} message - What was expected.
 * @returns {ProblemException} The problem.
 */
function invalidQuery(path: string, code: string, message: string): ProblemException {
  return new ProblemException({
    status: 400,
    code: 'request.invalid',
    detail: 'The request does not match its contract.',
    details: { issues: [{ in: 'query', path, code, message }] },
  });
}

/**
 * A period bound read exactly (`toExactInstant`).
 *
 * @param {string | undefined} value - The bound, if sent.
 * @param {string} path - Its parameter.
 * @returns {ExactInstant | null} The bound, or `null` without one.
 * @throws {ProblemException} `400 request.invalid` for a year outside 0001 to 9999 in UTC.
 */
function boundOf(value: string | undefined, path: string): ExactInstant | null {
  if (value === undefined) {
    return null;
  }
  const bound: ExactInstant | null = toExactInstant(value);
  if (bound === null) {
    throw invalidQuery(path, 'invalid_date', 'Expected an instant of the years 0001 to 9999.');
  }
  return bound;
}

/**
 * The filters of a request, with the categories sorted so that a cursor is bound to the filters
 * whatever their order (the query validator refuses a repeated one), an account id lower-cased as
 * the log keeps it, and the period bounds compared exactly as sent, then rounded up to the
 * microsecond the log stores for the SQL and the cursor (`ExactInstant`), never through a `Date`.
 * `occurredFrom` later than `occurredTo` answers `400 request.invalid`.
 *
 * @param {AuditLogQueryFilters} query - The validated query.
 * @returns {AuditLogFilters} The filters.
 * @throws {ProblemException} `400 request.invalid` for an inverted period, an unsupported year or an
 * actor id with a NUL character.
 */
function toFilters(query: AuditLogQueryFilters): AuditLogFilters {
  const occurredFrom: ExactInstant | null = boundOf(query.occurredFrom, 'occurredFrom');
  const occurredTo: ExactInstant | null = boundOf(query.occurredTo, 'occurredTo');
  if (
    occurredFrom !== null &&
    occurredTo !== null &&
    compareInstants(occurredFrom, occurredTo) > 0
  ) {
    throw invalidQuery(
      'occurredFrom',
      'invalid_range',
      'Expected occurredFrom at or before occurredTo.',
    );
  }
  const actorId: string | null = query.actorId ?? null;
  // PostgreSQL `text` takes no NUL character: refused here rather than by a failing statement.
  if (actorId?.includes('\u0000') === true) {
    throw invalidQuery(
      'actorId',
      'invalid_string',
      'Expected an actor id without a NUL character.',
    );
  }
  return {
    categories:
      query.category === undefined
        ? null
        : query.category.toSorted((left: string, right: string): number =>
            left.localeCompare(right),
          ),
    actorId: actorId !== null && UUID.test(actorId) ? actorId.toLowerCase() : actorId,
    occurredFrom: occurredFrom?.iso ?? null,
    occurredTo: occurredTo?.iso ?? null,
  };
}

/**
 * The internal routes of the audit log of the organization of the token
 * (`openapi/internal/organization-service.yaml`, tag `audit-log`): the gateway's `user` actor only,
 * an organization required. `installOrganizationAuthorityCachePolicy` sends
 * `Cache-Control: private, no-store` on every answer, refusals included.
 */
@Controller('internal/v1/audit-log')
@InternalAccess({ issuers: ['api-gateway'], actors: ['user'] })
export class AuditLogController {
  // #region Constructor
  /** Takes the queries of the log. */
  public constructor(
    private readonly listAuditLog: ListAuditLog,
    private readonly exportAuditLog: ExportAuditLog,
  ) {}
  // #endregion

  // #region Methods
  /**
   * `listAuditLogInternal`: one page of the log, the most recent first. A cursor is bound to the
   * filters it was made with; sent with others it answers `400 request.invalid`.
   *
   * @param {ListAuditLogQuery} query - The validated query.
   * @returns {Promise<AuditEntryPage>} The page.
   */
  @Get()
  public async list(@Query() query: ListAuditLogQuery): Promise<AuditEntryPage> {
    const filters: AuditLogFilters = toFilters(query);
    const binding: Readonly<Record<string, unknown>> = {
      category: filters.categories,
      actorId: filters.actorId,
      occurredFrom: filters.occurredFrom,
      occurredTo: filters.occurredTo,
    };
    const after: PagePosition | null = toPagePosition(query.cursor, binding, isAuditCursorKey);
    const output: ListAuditLogOutput = await answerRefusals(() =>
      this.listAuditLog.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        filters,
        after,
        limit: query.limit,
      }),
    );
    return {
      items: output.page.items.map(toAuditEntryResponse),
      nextCursor: toNextCursor(output.page.next, binding),
      retentionDays: output.retentionDays,
    };
  }

  /**
   * `exportAuditLogInternal`: the CSV file, streamed once every entry is read, so a refusal
   * (`422 audit-log.export-row-limit-reached` above 10,000 entries) comes before any byte. The rows
   * are encoded as the response drains (`pipeline`, with its backpressure), and the handler writes
   * the body itself, so neither the kit's `EtagInterceptor` nor the `ETag` and freshness check of
   * Express `send` make the file conditional. A client that goes away ends the stream. The headers
   * and labels follow the optional `language` the gateway forwards: French for `fr` or `fr-*`,
   * English otherwise and without it.
   *
   * @param {ExportAuditLogQuery} query - The validated query.
   * @param {Response} response - The response, written here.
   * @returns {Promise<void>} Resolves once the file is sent.
   */
  @Get('export')
  public async export(
    @Query() query: ExportAuditLogQuery,
    @Res() response: Response,
  ): Promise<void> {
    const output: ExportAuditLogOutput = await answerRefusals(() =>
      this.exportAuditLog.execute({
        actorUserId: toActorUserId(),
        organizationId: toOrganizationId(),
        filters: toFilters(query),
      }),
    );
    response
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', toAuditCsvDisposition(output.slug, output.exportedAt))
      .setHeader('Cache-Control', 'private, no-store');
    await pipeline(toAuditCsvStream(output.entries, query.language ?? null), response);
  }
  // #endregion
}
