import { randomBytes } from 'node:crypto';
import { CryptoConfigError } from './errors';

/** Required master key length: 256-bit. */
export const MASTER_KEY_BYTES = 32;

/** Known placeholder values that must never be accepted as a real key. */
const PLACEHOLDER_VALUES = new Set([
  'replace-with-output-of-openssl-rand-base64-32',
  'replace-with-a-long-random-string-min-32-chars',
  'changeme',
  'change-me',
  'your-master-key-here',
]);

/** Generate a fresh, base64-encoded 256-bit master key (for setup wizard/docs). */
export function generateMasterKey(): string {
  return randomBytes(MASTER_KEY_BYTES).toString('base64');
}

/** Shannon entropy in bits per byte for the given buffer (0..8). */
export function shannonEntropyBitsPerByte(buf: Buffer): number {
  if (buf.length === 0) return 0;
  const counts = new Array<number>(256).fill(0);
  for (const byte of buf) {
    counts[byte] = (counts[byte] ?? 0) + 1;
  }
  let entropy = 0;
  for (const count of counts) {
    if (count === 0) continue;
    const p = count / buf.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

/**
 * Decode the raw env value into 32 raw key bytes. Accepts base64 (the documented
 * format from `openssl rand -base64 32`) or 64-char hex. Throws on placeholders,
 * empty values, or anything that does not decode to exactly 32 bytes.
 */
export function decodeMasterKey(raw: string): Buffer {
  const value = raw.trim();
  if (value === '') {
    throw new CryptoConfigError('MASTER_ENCRYPTION_KEY is not set');
  }
  if (PLACEHOLDER_VALUES.has(value)) {
    throw new CryptoConfigError('MASTER_ENCRYPTION_KEY is still set to a placeholder value');
  }

  let buf: Buffer | null = null;
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    buf = Buffer.from(value, 'hex');
  } else {
    const decoded = Buffer.from(value, 'base64');
    if (decoded.length === MASTER_KEY_BYTES) {
      buf = decoded;
    }
  }
  if (buf === null || buf.length !== MASTER_KEY_BYTES) {
    throw new CryptoConfigError(
      `MASTER_ENCRYPTION_KEY must decode to ${MASTER_KEY_BYTES} bytes (256-bit) from base64 or hex`,
    );
  }
  return buf;
}

export interface MasterKeyValidationOptions {
  minDistinctBytes?: number;
  minEntropyBitsPerByte?: number;
}

/** Throw if the key material is too weak (low entropy / too few distinct bytes). */
export function validateMasterKey(buf: Buffer, options: MasterKeyValidationOptions = {}): void {
  const minDistinct = options.minDistinctBytes ?? 16;
  const minEntropy = options.minEntropyBitsPerByte ?? 3.5;

  if (buf.length !== MASTER_KEY_BYTES) {
    throw new CryptoConfigError(`Master key must be exactly ${MASTER_KEY_BYTES} bytes`);
  }
  const distinct = new Set(buf).size;
  if (distinct < minDistinct) {
    throw new CryptoConfigError(
      'MASTER_ENCRYPTION_KEY has insufficient entropy (too few distinct bytes)',
    );
  }
  if (shannonEntropyBitsPerByte(buf) < minEntropy) {
    throw new CryptoConfigError('MASTER_ENCRYPTION_KEY has insufficient entropy');
  }
}

/**
 * Load + validate the master key from a raw env value. Fails loudly (throws)
 * when missing, malformed, placeholder, or weak — satisfying the §7 requirement
 * that the app refuse to start without a strong key.
 */
export function loadMasterKey(
  raw: string | undefined,
  options?: MasterKeyValidationOptions,
): Buffer {
  if (raw === undefined) {
    throw new CryptoConfigError('MASTER_ENCRYPTION_KEY is not set');
  }
  const buf = decodeMasterKey(raw);
  validateMasterKey(buf, options);
  return buf;
}
