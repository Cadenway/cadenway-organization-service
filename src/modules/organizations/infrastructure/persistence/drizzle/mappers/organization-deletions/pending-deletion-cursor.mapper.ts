import { createHmac, timingSafeEqual } from 'node:crypto';

import { decodeCursor, encodeCursor, ProblemException } from '@cadenway/nest-common';
import { z } from 'zod';

import type { PendingDeletionCursor } from '../../../../../application/ports/outbound/pagination/organization-deletions/pending-deletion-cursor.port.js';

const SCOPE: string = 'organization-pending-deletions-v1:global';

/** Authenticates pending-deletion page positions and rejects cursors from other operations. */
export class AuthenticatedPendingDeletionCursor implements PendingDeletionCursor {
  // #region Properties
  /** The shared signing key, when configured. */
  private readonly key: Buffer | undefined;
  // #endregion

  // #region Constructor
  /** Accepts a base64url-encoded 32-byte key shared by all replicas. */
  public constructor(secret: string | undefined) {
    this.key = secret === undefined ? undefined : Buffer.from(secret, 'base64url');
  }
  // #endregion

  // #region Methods
  /** Reads a cursor, refusing an invalid or foreign one. */
  public read(cursor: string | undefined): string | null {
    const key: Buffer = this.requireKey();
    if (cursor === undefined) return null;
    const [body, signature, extra] = cursor.split('.', 3);
    if (
      cursor.length < 1 ||
      cursor.length > 1024 ||
      body === undefined ||
      signature === undefined ||
      extra !== undefined ||
      !/^[A-Za-z0-9_-]{43}$/u.test(signature) ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(this.sign(key, body)))
    ) {
      throw new ProblemException({
        status: 400,
        code: 'request.invalid',
        details: {
          issues: [
            { in: 'query', path: 'cursor', code: 'invalid_cursor', message: 'Invalid cursor.' },
          ],
        },
      });
    }
    const decoded = decodeCursor(body, SCOPE);
    if (decoded.sort.length !== 0 || !z.uuid().safeParse(decoded.id).success) {
      throw new ProblemException({
        status: 400,
        code: 'request.invalid',
        details: {
          issues: [
            { in: 'query', path: 'cursor', code: 'invalid_cursor', message: 'Invalid cursor.' },
          ],
        },
      });
    }
    return decoded.id;
  }

  /** Signs the last organization id, or returns null at the end. */
  public write(organizationId: string | null): string | null {
    if (organizationId === null) return null;
    const body: string = encodeCursor({ sort: [], id: organizationId }, SCOPE);
    return `${body}.${this.sign(this.requireKey(), body)}`;
  }

  private requireKey(): Buffer {
    if (this.key?.length !== 32)
      throw new ProblemException({ status: 503, code: 'organization.unavailable' });
    return this.key;
  }

  private sign(key: Buffer, body: string): string {
    return createHmac('sha256', key).update(SCOPE).update('.').update(body).digest('base64url');
  }
  // #endregion
}
