import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

import { Logger } from '@nestjs/common';

import type { IssuedInvitationLinkToken } from '../../../application/models/invitation-links/issued-invitation-link-token.model.js';
import type { InvitationLinkSecrets } from '../../../application/ports/outbound/security/invitation-links/invitation-link-secrets.port.js';

/**
 * Constant SEALED_PREFIX
 *
 * @description
 * Version of the sealed format: `v1.<iv>.<ciphertext and tag>`, both base64url.
 *
 * @type {string}
 */
const SEALED_PREFIX: string = 'v1';

/**
 * Function derive
 *
 * @description
 * A 32-byte key of one purpose, derived from the secret with HKDF-SHA-256, so the digest and the
 * encryption never share a key.
 *
 * @param {Buffer} secret - The 32 bytes of `INVITATION_LINK_SECRET`.
 * @param {string} purpose - What the key is for.
 * @returns {Buffer} The key.
 */
function derive(secret: Buffer, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), purpose, 32));
}

/**
 * Class KeyedInvitationLinkSecrets
 *
 * @description
 * `InvitationLinkSecrets` on Node's crypto, from the 32-byte `INVITATION_LINK_SECRET` the replicas
 * share: tokens of 256 random bits in base64url (43 characters), their HMAC-SHA-256 digest, and
 * AES-256-GCM with a random 96-bit nonce for the tokens and the replayed answers kept at rest. A
 * new secret makes every stored token unreadable and every link unknown: rotating it means
 * creating the links again.
 */
export class KeyedInvitationLinkSecrets implements InvitationLinkSecrets {
  // #region Properties
  /**
   * Property logger
   *
   * @description
   * Logger of the adapter, routed to the JSON logs of the kit; it never writes a sealed value.
   *
   * @type {Logger}
   * @readonly
   */
  private static readonly logger: Logger = new Logger(KeyedInvitationLinkSecrets.name);

  /**
   * Property reported
   *
   * @description
   * Whether this process already logged a value it could not open.
   *
   * @type {boolean}
   */
  private static reported: boolean = false;

  /**
   * Property digestKey
   *
   * @description
   * The key of the digests.
   *
   * @type {Buffer}
   * @readonly
   */
  private readonly digestKey: Buffer;

  /**
   * Property encryptionKey
   *
   * @description
   * The key of the encryption at rest.
   *
   * @type {Buffer}
   * @readonly
   */
  private readonly encryptionKey: Buffer;
  // #endregion

  // #region Constructor
  /**
   * Constructor
   *
   * @description
   * Derives the two keys from the secret.
   *
   * @param {string} secret - 32 bytes in canonical base64url.
   * @constructor
   * @throws {Error} When the secret is not 32 bytes.
   */
  public constructor(secret: string) {
    const bytes: Buffer = Buffer.from(secret, 'base64url');
    if (bytes.length !== 32) {
      throw new Error('The invitation link secret must be 32 bytes.');
    }
    this.digestKey = derive(bytes, 'cadenway organization-service invitation-link digest v1');
    this.encryptionKey = derive(bytes, 'cadenway organization-service invitation-link sealing v1');
  }
  // #endregion

  // #region Methods
  /**
   * Method issue
   *
   * @description
   * A new token of 256 random bits.
   *
   * @returns {IssuedInvitationLinkToken} The token, its digest and its sealed form.
   */
  public issue(): IssuedInvitationLinkToken {
    const token: string = randomBytes(32).toString('base64url');
    return { token, digest: this.digestOf(token), sealedToken: this.seal(token) };
  }

  /**
   * Method digestOf
   *
   * @description
   * The HMAC-SHA-256 of a token, in lowercase hexadecimal.
   *
   * @param {string} token - The token.
   * @returns {string} Its digest.
   */
  public digestOf(token: string): string {
    return createHmac('sha256', this.digestKey).update(token, 'utf8').digest('hex');
  }

  /**
   * Method seal
   *
   * @description
   * Encrypts a text with AES-256-GCM.
   *
   * @param {string} text - The text.
   * @returns {string} `v1.<iv>.<ciphertext and tag>`.
   */
  public seal(text: string): string {
    const iv: Buffer = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const sealed: Buffer = Buffer.concat([
      cipher.update(text, 'utf8'),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return `${SEALED_PREFIX}.${iv.toString('base64url')}.${sealed.toString('base64url')}`;
  }

  /**
   * Method open
   *
   * @description
   * Decrypts and authenticates a text `seal` produced with the current key. A value sealed under a
   * retired key (or altered) does not authenticate: it answers `null`, and the first such value of
   * the process is logged at `warn`, without the value, so a key rotation shows in the logs once.
   *
   * @param {string} sealed - The sealed form.
   * @returns {string | null} The text, or `null` when it does not authenticate.
   */
  public open(sealed: string): string | null {
    const [prefix, iv, body] = sealed.split('.');
    const bytes: Buffer = Buffer.from(body ?? '', 'base64url');
    if (prefix !== SEALED_PREFIX || iv === undefined || bytes.length < 16) {
      return this.unreadable();
    }
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.encryptionKey,
        Buffer.from(iv, 'base64url'),
      );
      decipher.setAuthTag(bytes.subarray(bytes.length - 16));
      return Buffer.concat([
        decipher.update(bytes.subarray(0, bytes.length - 16)),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      return this.unreadable();
    }
  }

  /**
   * Method unreadable
   *
   * @description
   * Reports, once per process, a sealed value the current key cannot open.
   *
   * @returns {null} Always.
   */
  private unreadable(): null {
    if (!KeyedInvitationLinkSecrets.reported) {
      KeyedInvitationLinkSecrets.reported = true;
      KeyedInvitationLinkSecrets.logger.warn(
        'A sealed invitation link value does not open with INVITATION_LINK_SECRET; it is treated as gone.',
      );
    }
    return null;
  }
  // #endregion
}
