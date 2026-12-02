import { createHmac, timingSafeEqual } from 'node:crypto';

import { decodeCursor, encodeCursor, ProblemException } from '@cadenway/nest-common';
import { z } from 'zod';

import type { DeletedOrganizationPosition } from '../../../../application/models/organization-deletions/deleted-organization-position.model.js';
import { unavailableSearchAuthority } from '../../errors/search/search-authority.problem.js';

/**
 * Constant SCOPE
 *
 * @description
 * What a cursor of the deleted organizations is bound to: this operation, across organizations.
 * The key it is signed with is shared with the Search export; this scope keeps either cursor from
 * being read as the other.
 *
 * @type {string}
 */
const SCOPE: string = 'organization-deleted-organizations-v1:global';

/**
 * Function invalidCursor
 *
 * @description
 * The refusal of a cursor this operation did not issue: `400 request.invalid`.
 *
 * @returns {ProblemException} The problem.
 */
function invalidCursor(): ProblemException {
  return new ProblemException({
    status: 400,
    code: 'request.invalid',
    details: {
      issues: [{ in: 'query', path: 'cursor', code: 'invalid_cursor', message: 'Invalid cursor.' }],
    },
  });
}

/**
 * Class DeletedOrganizationCursor
 *
 * @description
 * The opaque, authenticated cursor of `GET /internal/v1/deleted-organizations`: the last returned
 * tombstone (`deletedAt`, organization id), signed with HMAC-SHA-256 under
 * `SEARCH_PROJECTION_CURSOR_SECRET` and bound to this operation. Without the key, the export
 * answers `503 organization.unavailable`.
 */
export class DeletedOrganizationCursor {
  // #region Properties
  /**
   * Property key
   *
   * @description
   * The key shared by every replica, or `undefined` when it is not configured.
   *
   * @type {Buffer | undefined}
   * @readonly
   */
  private readonly key: Buffer | undefined;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Accepts the configured base64url-encoded 32-byte key.
   *
   * @param {string | undefined} secret - The key, or `undefined`.
   * @constructor
   */
  public constructor(secret: string | undefined) {
    this.key = secret === undefined ? undefined : Buffer.from(secret, 'base64url');
  }
  // #endregion

  // #region Methods
  /**
   * Method read
   *
   * @description
   * Decodes a cursor this operation issued.
   *
   * @param {string | undefined} cursor - The `cursor` query parameter.
   * @returns {DeletedOrganizationPosition | null} Where the page starts, `null` for the first.
   * @throws {ProblemException} `400 request.invalid`, or `503 organization.unavailable` without a key.
   */
  public read(cursor: string | undefined): DeletedOrganizationPosition | null {
    const key: Buffer = this.requireKey();
    if (cursor === undefined) {
      return null;
    }
    if (cursor.length < 1 || cursor.length > 1024) {
      throw invalidCursor();
    }
    const [body, signature, extra] = cursor.split('.', 3);
    if (
      body === undefined ||
      signature === undefined ||
      extra !== undefined ||
      !/^[A-Za-z0-9_-]{43}$/u.test(signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(this.signature(key, body)))
    ) {
      throw invalidCursor();
    }
    const decoded = decodeCursor(body, SCOPE);
    const deletedAt: unknown = decoded.sort[0];
    if (
      decoded.sort.length !== 1 ||
      typeof deletedAt !== 'string' ||
      Number.isNaN(Date.parse(deletedAt)) ||
      !z.uuid().safeParse(decoded.id).success
    ) {
      throw invalidCursor();
    }
    return { deletedAt: new Date(deletedAt), organizationId: decoded.id };
  }

  /**
   * Method write
   *
   * @description
   * Encodes the last returned tombstone, or `null` at the end.
   *
   * @param {DeletedOrganizationPosition | null} position - The last returned tombstone.
   * @returns {string | null} The `nextCursor`.
   */
  public write(position: DeletedOrganizationPosition | null): string | null {
    if (position === null) {
      return null;
    }
    const body: string = encodeCursor(
      { sort: [position.deletedAt.toISOString()], id: position.organizationId },
      SCOPE,
    );
    return `${body}.${this.signature(this.requireKey(), body)}`;
  }

  /**
   * Method requireKey
   *
   * @description
   * The key, or the `503` of an export that cannot authenticate its cursors.
   *
   * @returns {Buffer} The key.
   */
  private requireKey(): Buffer {
    if (this.key?.length !== 32) {
      throw unavailableSearchAuthority();
    }
    return this.key;
  }

  /**
   * Method signature
   *
   * @description
   * The HMAC of a cursor body under the scope of this operation.
   *
   * @param {Buffer} key - The key.
   * @param {string} body - The encoded body.
   * @returns {string} The signature in base64url.
   */
  private signature(key: Buffer, body: string): string {
    return createHmac('sha256', key).update(SCOPE).update('.').update(body).digest('base64url');
  }
  // #endregion
}
