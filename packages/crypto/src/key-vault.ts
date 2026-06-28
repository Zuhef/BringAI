import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { CryptoConfigError, DecryptionError } from './errors';
import { loadMasterKey, type MasterKeyValidationOptions } from './master-key';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12; // 96-bit nonce, recommended for GCM
const KEY_BYTES = 32; // 256-bit
const RECORD_VERSION = 1;
/** AAD that binds the wrapped DEK to this scheme/version. */
const DEK_WRAP_AAD = Buffer.from('uag-dek-wrap-v1', 'utf8');

/**
 * Encrypted envelope record, safe to persist as JSON. Contains:
 * - the data ciphertext + its IV + GCM auth tag, and
 * - the per-record Data Encryption Key (DEK), itself encrypted ("wrapped")
 *   under the master Key Encryption Key (KEK), with its own IV + auth tag.
 * No plaintext or key material is present.
 */
export interface EncryptedRecord {
  /** Record schema version. */
  v: number;
  alg: 'AES-256-GCM';
  /** base64 of the wrapped (KEK-encrypted) DEK. */
  dek: string;
  /** base64 IV used to wrap the DEK. */
  dekIv: string;
  /** base64 GCM auth tag for the wrapped DEK. */
  dekTag: string;
  /** base64 IV used to encrypt the data. */
  iv: string;
  /** base64 GCM auth tag for the data. */
  tag: string;
  /** base64 data ciphertext. */
  data: string;
}

interface GcmParts {
  iv: Buffer;
  ciphertext: Buffer;
  tag: Buffer;
}

function gcmEncrypt(key: Buffer, plaintext: Buffer, aad?: Buffer): GcmParts {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  if (aad !== undefined) cipher.setAAD(aad);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv, ciphertext, tag };
}

function gcmDecrypt(
  key: Buffer,
  iv: Buffer,
  ciphertext: Buffer,
  tag: Buffer,
  aad?: Buffer,
): Buffer {
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    if (aad !== undefined) decipher.setAAD(aad);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    // Generic error — never reveal whether key or tag was at fault.
    throw new DecryptionError();
  }
}

function fromB64(value: string): Buffer {
  return Buffer.from(value, 'base64');
}

/**
 * Envelope-encryption key vault. One instance per process, holding the master
 * KEK in memory. Use {@link KeyVault.fromEnv} at startup so the process refuses
 * to boot without a strong `MASTER_ENCRYPTION_KEY`.
 */
export class KeyVault {
  readonly #masterKey: Buffer;

  constructor(masterKey: Buffer) {
    if (masterKey.length !== KEY_BYTES) {
      throw new CryptoConfigError(`Master key must be ${KEY_BYTES} bytes`);
    }
    this.#masterKey = masterKey;
  }

  static fromEnv(
    env: Record<string, string | undefined> = process.env,
    options?: MasterKeyValidationOptions,
  ): KeyVault {
    return new KeyVault(loadMasterKey(env.MASTER_ENCRYPTION_KEY, options));
  }

  /**
   * Encrypt a UTF-8 string. `aad` optionally binds the ciphertext to a context
   * (e.g. `"user:<id>"`) so a record cannot be silently relocated to another
   * owner without decryption failing.
   */
  encrypt(plaintext: string, aad?: string): EncryptedRecord {
    const aadBuf = aad === undefined ? undefined : Buffer.from(aad, 'utf8');
    const dek = randomBytes(KEY_BYTES);
    try {
      const data = gcmEncrypt(dek, Buffer.from(plaintext, 'utf8'), aadBuf);
      const wrapped = gcmEncrypt(this.#masterKey, dek, DEK_WRAP_AAD);
      return {
        v: RECORD_VERSION,
        alg: 'AES-256-GCM',
        dek: wrapped.ciphertext.toString('base64'),
        dekIv: wrapped.iv.toString('base64'),
        dekTag: wrapped.tag.toString('base64'),
        iv: data.iv.toString('base64'),
        tag: data.tag.toString('base64'),
        data: data.ciphertext.toString('base64'),
      };
    } finally {
      dek.fill(0); // best-effort zeroization of the plaintext DEK
    }
  }

  /** Decrypt a record produced by {@link encrypt}. Throws {@link DecryptionError} on any mismatch. */
  decrypt(record: EncryptedRecord, aad?: string): string {
    if (record.v !== RECORD_VERSION || record.alg !== 'AES-256-GCM') {
      throw new DecryptionError('Unsupported record version or algorithm');
    }
    const aadBuf = aad === undefined ? undefined : Buffer.from(aad, 'utf8');
    const dek = gcmDecrypt(
      this.#masterKey,
      fromB64(record.dekIv),
      fromB64(record.dek),
      fromB64(record.dekTag),
      DEK_WRAP_AAD,
    );
    try {
      const plaintext = gcmDecrypt(
        dek,
        fromB64(record.iv),
        fromB64(record.data),
        fromB64(record.tag),
        aadBuf,
      );
      return plaintext.toString('utf8');
    } finally {
      dek.fill(0);
    }
  }
}
