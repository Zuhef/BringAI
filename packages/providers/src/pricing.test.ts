import { describe, it, expect } from 'vitest';
import { calculateCost, findPricing, PRICING_TABLE } from './pricing';

describe('findPricing', () => {
  it('matches exact model ids', () => {
    expect(findPricing('gpt-4o')).toEqual(PRICING_TABLE['gpt-4o']);
  });

  it('strips a date snapshot suffix', () => {
    expect(findPricing('gpt-4o-2024-08-06')).toEqual(PRICING_TABLE['gpt-4o']);
  });

  it('matches a claude snapshot via longest-prefix', () => {
    expect(findPricing('claude-3-5-sonnet-20241022')).toEqual(PRICING_TABLE['claude-3-5-sonnet']);
  });

  it('returns undefined for unknown models', () => {
    expect(findPricing('totally-unknown-model-xyz')).toBeUndefined();
  });
});

describe('calculateCost', () => {
  it('computes an accurate cost for gpt-4o', () => {
    const cost = calculateCost('gpt-4o', {
      prompt_tokens: 1000,
      completion_tokens: 500,
      total_tokens: 1500,
    });
    // 1000/1e6 * $2.50 = $0.0025 ; 500/1e6 * $10 = $0.005
    expect(cost?.promptCost).toBeCloseTo(0.0025, 8);
    expect(cost?.completionCost).toBeCloseTo(0.005, 8);
    expect(cost?.totalCost).toBeCloseTo(0.0075, 8);
    expect(cost?.currency).toBe('USD');
  });

  it('computes an accurate cost for claude-3-5-haiku', () => {
    const cost = calculateCost('claude-3-5-haiku', {
      prompt_tokens: 2_000_000,
      completion_tokens: 1_000_000,
      total_tokens: 3_000_000,
    });
    // 2M * $0.80/M = $1.60 ; 1M * $4/M = $4.00
    expect(cost?.promptCost).toBeCloseTo(1.6, 6);
    expect(cost?.completionCost).toBeCloseTo(4, 6);
    expect(cost?.totalCost).toBeCloseTo(5.6, 6);
  });

  it('returns null for unknown models rather than a fabricated 0', () => {
    expect(
      calculateCost('mystery-model', {
        prompt_tokens: 100,
        completion_tokens: 100,
        total_tokens: 200,
      }),
    ).toBeNull();
  });
});
