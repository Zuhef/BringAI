import { describe, it, expect } from 'vitest';
import { TokenBucketRateLimiter } from './rate-limit';

describe('TokenBucketRateLimiter', () => {
  it('allows up to the limit then blocks with a positive retry-after', () => {
    const now = 1000;
    const rl = new TokenBucketRateLimiter(() => now);
    expect(rl.check('k', 2, 60).allowed).toBe(true);
    expect(rl.check('k', 2, 60).allowed).toBe(true);
    const blocked = rl.check('k', 2, 60);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('refills over time', () => {
    let t = 0;
    const rl = new TokenBucketRateLimiter(() => t);
    expect(rl.check('k', 1, 60).allowed).toBe(true);
    expect(rl.check('k', 1, 60).allowed).toBe(false);
    t = 60_000; // a full window later
    expect(rl.check('k', 1, 60).allowed).toBe(true);
  });

  it('isolates buckets by key', () => {
    const now = 0;
    const rl = new TokenBucketRateLimiter(() => now);
    expect(rl.check('a', 1, 60).allowed).toBe(true);
    expect(rl.check('a', 1, 60).allowed).toBe(false);
    expect(rl.check('b', 1, 60).allowed).toBe(true);
  });
});
