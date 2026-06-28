import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import {
  MASTER_KEY_BYTES,
  decodeMasterKey,
  generateMasterKey,
  loadMasterKey,
  shannonEntropyBitsPerByte,
  validateMasterKey,
} from './master-key';
import { CryptoConfigError } from './errors';

describe('generateMasterKey', () => {
  it('produces a base64 string that decodes to 32 bytes', () => {
    const key = generateMasterKey();
    expect(Buffer.from(key, 'base64')).toHaveLength(MASTER_KEY_BYTES);
  });

  it('produces keys that pass loadMasterKey validation', () => {
    const key = generateMasterKey();
    expect(loadMasterKey(key)).toHaveLength(MASTER_KEY_BYTES);
  });

  it('produces a different key each call', () => {
    expect(generateMasterKey()).not.toBe(generateMasterKey());
  });
});

describe('decodeMasterKey', () => {
  it('accepts 64-char hex', () => {
    const hex = randomBytes(32).toString('hex');
    expect(decodeMasterKey(hex)).toHaveLength(32);
  });

  it('accepts base64 of 32 bytes', () => {
    const b64 = randomBytes(32).toString('base64');
    expect(decodeMasterKey(b64)).toHaveLength(32);
  });

  it.each([
    ['empty', ''],
    ['placeholder', 'replace-with-output-of-openssl-rand-base64-32'],
    ['too short', Buffer.from('shortkey').toString('base64')],
    ['garbage', 'not-a-valid-key!!!'],
  ])('rejects %s', (_label, value) => {
    expect(() => decodeMasterKey(value)).toThrow(CryptoConfigError);
  });
});

describe('shannonEntropyBitsPerByte', () => {
  it('is 0 for a uniform buffer', () => {
    expect(shannonEntropyBitsPerByte(Buffer.alloc(32, 7))).toBe(0);
  });

  it('is high for random data', () => {
    expect(shannonEntropyBitsPerByte(randomBytes(1024))).toBeGreaterThan(7);
  });
});

describe('validateMasterKey', () => {
  it('rejects an all-zero key', () => {
    expect(() => validateMasterKey(Buffer.alloc(32, 0))).toThrow(CryptoConfigError);
  });

  it('rejects a low-distinct-byte key', () => {
    const weak = Buffer.concat([Buffer.alloc(16, 1), Buffer.alloc(16, 2)]); // 2 distinct bytes
    expect(() => validateMasterKey(weak)).toThrow(CryptoConfigError);
  });

  it('rejects wrong length', () => {
    expect(() => validateMasterKey(randomBytes(16))).toThrow(CryptoConfigError);
  });

  it('accepts a strong random key', () => {
    expect(() => validateMasterKey(randomBytes(32))).not.toThrow();
  });
});

describe('loadMasterKey', () => {
  it('throws when the value is undefined', () => {
    expect(() => loadMasterKey(undefined)).toThrow(CryptoConfigError);
  });
});
