import { describe, it, expect } from 'vitest';
import {
  assertKeyActive,
  assertModelAllowed,
  assertWithinSpendCap,
  hashVirtualKey,
  mintVirtualKey,
  remainingBudgetUsd,
  verifyVirtualKey,
  type VirtualKeyRecord,
} from './virtual-key';
import { ForbiddenError, KeyExpiredError, KeyInactiveError, SpendCapExceededError } from './errors';

function record(overrides: Partial<VirtualKeyRecord> = {}): VirtualKeyRecord {
  return {
    id: 'vk_1',
    hash: 'h',
    status: 'active',
    spendCapUsd: null,
    spentUsd: 0,
    expiresAt: null,
    allowedModels: null,
    credentialIds: ['cred_1'],
    ...overrides,
  };
}

describe('mint/hash/verify', () => {
  it('mints a prefixed live key whose plaintext is not the stored hash', () => {
    const minted = mintVirtualKey('live');
    expect(minted.plaintext.startsWith('uag_live_')).toBe(true);
    expect(minted.prefix).toBe('uag_live_');
    expect(minted.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(minted.plaintext).not.toContain(minted.hash);
  });

  it('mints test-mode keys', () => {
    expect(mintVirtualKey('test').plaintext.startsWith('uag_test_')).toBe(true);
  });

  it('produces a unique key each time', () => {
    expect(mintVirtualKey().plaintext).not.toBe(mintVirtualKey().plaintext);
  });

  it('hashes deterministically', () => {
    expect(hashVirtualKey('uag_live_abc')).toBe(hashVirtualKey('uag_live_abc'));
  });

  it('verifies a correct key and rejects a wrong one', () => {
    const minted = mintVirtualKey();
    expect(verifyVirtualKey(minted.plaintext, minted.hash)).toBe(true);
    expect(verifyVirtualKey('uag_live_wrong', minted.hash)).toBe(false);
  });

  it('rejects a malformed/short stored hash without throwing', () => {
    expect(verifyVirtualKey('anything', 'zz')).toBe(false);
    expect(verifyVirtualKey('anything', '')).toBe(false);
  });
});

describe('assertKeyActive', () => {
  it('passes for an active, non-expired key', () => {
    expect(() => assertKeyActive(record())).not.toThrow();
  });

  it('throws for a revoked key', () => {
    expect(() => assertKeyActive(record({ status: 'revoked' }))).toThrow(KeyInactiveError);
  });

  it('throws for an expired key', () => {
    expect(() =>
      assertKeyActive(record({ expiresAt: new Date('2000-01-01') }), new Date('2024-01-01')),
    ).toThrow(KeyExpiredError);
  });

  it('passes for a future expiry', () => {
    expect(() =>
      assertKeyActive(record({ expiresAt: new Date('2999-01-01') }), new Date('2024-01-01')),
    ).not.toThrow();
  });
});

describe('assertModelAllowed', () => {
  it('allows any model when allowedModels is null', () => {
    expect(() => assertModelAllowed(record(), 'gpt-4o')).not.toThrow();
  });

  it('allows a listed model', () => {
    expect(() => assertModelAllowed(record({ allowedModels: ['gpt-4o'] }), 'gpt-4o')).not.toThrow();
  });

  it('blocks an unlisted model', () => {
    expect(() =>
      assertModelAllowed(record({ allowedModels: ['gpt-4o'] }), 'claude-3-opus'),
    ).toThrow(ForbiddenError);
  });
});

describe('assertWithinSpendCap', () => {
  it('never throws when uncapped', () => {
    expect(() => assertWithinSpendCap(record({ spendCapUsd: null, spentUsd: 1000 }))).not.toThrow();
  });

  it('passes when spend is below the cap', () => {
    expect(() => assertWithinSpendCap(record({ spendCapUsd: 10, spentUsd: 5 }))).not.toThrow();
  });

  it('rejects once the cap is reached', () => {
    expect(() => assertWithinSpendCap(record({ spendCapUsd: 10, spentUsd: 10 }))).toThrow(
      SpendCapExceededError,
    );
  });

  it('rejects when the projected cost would exceed the cap', () => {
    expect(() => assertWithinSpendCap(record({ spendCapUsd: 10, spentUsd: 5 }), 6)).toThrow(
      SpendCapExceededError,
    );
  });
});

describe('remainingBudgetUsd', () => {
  it('returns null when uncapped', () => {
    expect(remainingBudgetUsd(record({ spendCapUsd: null }))).toBeNull();
  });

  it('returns the remaining budget, floored at 0', () => {
    expect(remainingBudgetUsd(record({ spendCapUsd: 10, spentUsd: 4 }))).toBe(6);
    expect(remainingBudgetUsd(record({ spendCapUsd: 10, spentUsd: 12 }))).toBe(0);
  });
});
