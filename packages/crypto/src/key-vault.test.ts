import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { KeyVault, type EncryptedRecord } from './key-vault';
import { CryptoConfigError, DecryptionError } from './errors';

function newVault(): KeyVault {
  return new KeyVault(randomBytes(32));
}

/** Corrupt the first base64 character of a field so decoded bytes differ. */
function corrupt(value: string): string {
  const first = value[0] ?? 'A';
  return (first === 'A' ? 'B' : 'A') + value.slice(1);
}

describe('KeyVault round-trip', () => {
  const vault = newVault();

  it.each([
    ['ascii', 'sk-test-not-a-real-key-1234567890'],
    ['unicode', '🔐 héllo wörld — ключ'],
    ['empty', ''],
    ['long', 'x'.repeat(10_000)],
    ['json', JSON.stringify({ apiKey: 'sk-abc', nested: [1, 2, 3] })],
  ])('encrypts and decrypts %s', (_label, plaintext) => {
    const record = vault.encrypt(plaintext);
    expect(vault.decrypt(record)).toBe(plaintext);
  });
});

describe('KeyVault stored form', () => {
  it('never stores the plaintext (ciphertext != plaintext)', () => {
    const vault = newVault();
    const secret = 'sk-SUPER-SECRET-VALUE-9999999999';
    const record = vault.encrypt(secret);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('SUPER-SECRET');
    // decoded ciphertext bytes must not equal the plaintext bytes
    expect(Buffer.from(record.data, 'base64').toString('utf8')).not.toBe(secret);
  });

  it('uses a unique IV, ciphertext, and wrapped DEK per encryption', () => {
    const vault = newVault();
    const a = vault.encrypt('same-plaintext');
    const b = vault.encrypt('same-plaintext');
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
    expect(a.dek).not.toBe(b.dek);
    expect(a.dekIv).not.toBe(b.dekIv);
  });
});

describe('KeyVault tamper detection', () => {
  const vault = newVault();
  const base = (): EncryptedRecord => vault.encrypt('authenticated-value');

  it('rejects tampered data ciphertext', () => {
    const r = base();
    expect(() => vault.decrypt({ ...r, data: corrupt(r.data) })).toThrow(DecryptionError);
  });

  it('rejects a tampered data auth tag', () => {
    const r = base();
    expect(() => vault.decrypt({ ...r, tag: corrupt(r.tag) })).toThrow(DecryptionError);
  });

  it('rejects a tampered wrapped DEK', () => {
    const r = base();
    expect(() => vault.decrypt({ ...r, dek: corrupt(r.dek) })).toThrow(DecryptionError);
  });

  it('rejects a tampered DEK auth tag', () => {
    const r = base();
    expect(() => vault.decrypt({ ...r, dekTag: corrupt(r.dekTag) })).toThrow(DecryptionError);
  });

  it('rejects an unsupported record version', () => {
    const r = base();
    expect(() => vault.decrypt({ ...r, v: 99 })).toThrow(DecryptionError);
  });
});

describe('KeyVault key isolation', () => {
  it('cannot decrypt a record produced by a vault with a different master key', () => {
    const a = newVault();
    const b = newVault();
    const record = a.encrypt('cross-key-secret');
    expect(() => b.decrypt(record)).toThrow(DecryptionError);
  });
});

describe('KeyVault AAD binding', () => {
  const vault = newVault();

  it('decrypts when AAD matches', () => {
    const record = vault.encrypt('value', 'user:alice');
    expect(vault.decrypt(record, 'user:alice')).toBe('value');
  });

  it('fails when AAD differs', () => {
    const record = vault.encrypt('value', 'user:alice');
    expect(() => vault.decrypt(record, 'user:bob')).toThrow(DecryptionError);
  });

  it('fails when AAD is omitted on decrypt', () => {
    const record = vault.encrypt('value', 'user:alice');
    expect(() => vault.decrypt(record)).toThrow(DecryptionError);
  });
});

describe('KeyVault.fromEnv', () => {
  it('constructs from a valid env value', () => {
    const key = randomBytes(32).toString('base64');
    const vault = KeyVault.fromEnv({ MASTER_ENCRYPTION_KEY: key });
    const record = vault.encrypt('env-secret');
    expect(vault.decrypt(record)).toBe('env-secret');
  });

  it('throws when the env value is missing', () => {
    expect(() => KeyVault.fromEnv({})).toThrow(CryptoConfigError);
  });

  it('throws when the env value is weak', () => {
    expect(() =>
      KeyVault.fromEnv({ MASTER_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') }),
    ).toThrow(CryptoConfigError);
  });
});
