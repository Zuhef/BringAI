import type { RateLimiter, RateLimitResult } from './types';

interface Bucket {
  tokens: number;
  updatedAt: number;
}

/**
 * In-memory token-bucket rate limiter (§7). Keyed by an arbitrary string
 * (virtual-key id or client IP). Tokens refill continuously at `limit /
 * windowSeconds` per second. The production deployment swaps this for a
 * Redis-backed bucket using the same interface.
 */
export class TokenBucketRateLimiter implements RateLimiter {
  readonly #buckets = new Map<string, Bucket>();
  readonly #now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.#now = now;
  }

  check(key: string, limit: number, windowSeconds: number): RateLimitResult {
    if (limit <= 0) return { allowed: false, retryAfterSeconds: windowSeconds };
    const now = this.#now();
    const refillPerMs = limit / (windowSeconds * 1000);

    const bucket = this.#buckets.get(key) ?? { tokens: limit, updatedAt: now };
    const elapsed = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(limit, bucket.tokens + elapsed * refillPerMs);
    bucket.updatedAt = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      this.#buckets.set(key, bucket);
      return { allowed: true, retryAfterSeconds: 0 };
    }

    this.#buckets.set(key, bucket);
    const deficit = 1 - bucket.tokens;
    const retryAfterSeconds = Math.max(1, Math.ceil(deficit / refillPerMs / 1000));
    return { allowed: false, retryAfterSeconds };
  }
}
