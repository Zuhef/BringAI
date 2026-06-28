import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { VIRTUAL_KEY_LIVE_PREFIX, VIRTUAL_KEY_TEST_PREFIX } from './constants';
import { ForbiddenError, KeyExpiredError, KeyInactiveError, SpendCapExceededError } from './errors';

/**
 * Virtual-key token handling and enforcement.
 *
 * Virtual keys are high-entropy random tokens (`uag_live_…`) handed to
 * downstream apps. Only a SHA-256 hash is ever stored — the plaintext is shown
 * once at mint time and never persisted, so a database compromise does not leak
 * usable keys. Verification is constant-time.
 */

const SECRET_BYTES = 32;

export interface MintedVirtualKey {
  /** Full key, shown to the user exactly once. */
  plaintext: string;
  /** SHA-256 hex hash to persist (the only stored form). */
  hash: string;
  /** Human-facing prefix, e.g. `uag_live_`. */
  prefix: string;
  /** Last 4 chars of the secret, safe to store/display for identification. */
  last4: string;
}

export function hashVirtualKey(plaintext: string): string {
  return createHash('sha256').update(plaintext, 'utf8').digest('hex');
}

export function mintVirtualKey(mode: 'live' | 'test' = 'live'): MintedVirtualKey {
  const prefix = mode === 'live' ? VIRTUAL_KEY_LIVE_PREFIX : VIRTUAL_KEY_TEST_PREFIX;
  const secret = randomBytes(SECRET_BYTES).toString('base64url');
  const plaintext = `${prefix}${secret}`;
  return { plaintext, hash: hashVirtualKey(plaintext), prefix, last4: secret.slice(-4) };
}

/** Constant-time comparison of a presented key against a stored SHA-256 hash. */
export function verifyVirtualKey(presented: string, storedHash: string): boolean {
  const presentedDigest = Buffer.from(hashVirtualKey(presented), 'hex');
  let storedDigest: Buffer;
  try {
    storedDigest = Buffer.from(storedHash, 'hex');
  } catch {
    return false;
  }
  if (presentedDigest.length !== storedDigest.length || storedDigest.length === 0) {
    return false;
  }
  return timingSafeEqual(presentedDigest, storedDigest);
}

export interface VirtualKeyRecord {
  id: string;
  hash: string;
  status: 'active' | 'revoked';
  /** USD cap on cumulative spend; `null` means unlimited. */
  spendCapUsd: number | null;
  /** Cumulative USD spent so far. */
  spentUsd: number;
  /** Expiry timestamp; `null` means no expiry. */
  expiresAt: Date | null;
  /** Allow-list of model ids; `null` means all models permitted. */
  allowedModels: string[] | null;
  /** Underlying provider credential ids this key may use. */
  credentialIds: string[];
}

/** Throw if the key is revoked or expired. */
export function assertKeyActive(key: VirtualKeyRecord, now: Date = new Date()): void {
  if (key.status !== 'active') {
    throw new KeyInactiveError();
  }
  if (key.expiresAt !== null && key.expiresAt.getTime() <= now.getTime()) {
    throw new KeyExpiredError();
  }
}

/** Throw if the requested model is not permitted for this key. */
export function assertModelAllowed(key: VirtualKeyRecord, model: string): void {
  if (key.allowedModels !== null && !key.allowedModels.includes(model)) {
    throw new ForbiddenError(`Model "${model}" is not permitted for this key`);
  }
}

/**
 * Throw if this key's spend cap is already reached, or if the projected cost of
 * the pending call would exceed it. Called BEFORE the upstream request (§6.3).
 */
export function assertWithinSpendCap(key: VirtualKeyRecord, projectedCostUsd = 0): void {
  if (key.spendCapUsd === null) return;
  if (key.spentUsd >= key.spendCapUsd) {
    throw new SpendCapExceededError();
  }
  if (key.spentUsd + projectedCostUsd > key.spendCapUsd) {
    throw new SpendCapExceededError();
  }
}

/** Remaining USD budget, or `null` if uncapped. */
export function remainingBudgetUsd(key: VirtualKeyRecord): number | null {
  if (key.spendCapUsd === null) return null;
  return Math.max(0, key.spendCapUsd - key.spentUsd);
}
