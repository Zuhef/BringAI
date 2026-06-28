import { describe, it, expect } from 'vitest';
import { selectExpiredKeyIds, type ExpirableKey } from './jobs/expire-keys';
import { evaluateBudgetAlert, periodStart } from './jobs/budget-alerts';
import { summarizeUsage, type UsageRow } from './jobs/usage-rollup';

describe('selectExpiredKeyIds', () => {
  const now = new Date('2024-06-01T12:00:00Z');
  const keys: ExpirableKey[] = [
    { id: 'active-no-expiry', status: 'active', expiresAt: null },
    { id: 'active-future', status: 'active', expiresAt: new Date('2999-01-01') },
    { id: 'active-expired', status: 'active', expiresAt: new Date('2024-05-01') },
    { id: 'revoked-expired', status: 'revoked', expiresAt: new Date('2024-05-01') },
  ];

  it('selects only active keys past expiry', () => {
    expect(selectExpiredKeyIds(keys, now)).toEqual(['active-expired']);
  });

  it('treats exact expiry boundary as expired', () => {
    const keysAtBoundary: ExpirableKey[] = [{ id: 'k', status: 'active', expiresAt: now }];
    expect(selectExpiredKeyIds(keysAtBoundary, now)).toEqual(['k']);
  });
});

describe('evaluateBudgetAlert', () => {
  const base = {
    capUsd: 100,
    notifyAt80: true,
    notifyAt100: true,
    lastNotifiedThreshold: 0 as const,
  };

  it('does not fire below 80%', () => {
    expect(evaluateBudgetAlert({ ...base, spentUsd: 79 })).toBeNull();
  });

  it('fires 80 at the 80% threshold', () => {
    expect(evaluateBudgetAlert({ ...base, spentUsd: 80 })).toBe(80);
  });

  it('fires 100 at the 100% threshold', () => {
    expect(evaluateBudgetAlert({ ...base, spentUsd: 100 })).toBe(100);
  });

  it('does not re-fire 80 once already notified at 80', () => {
    expect(evaluateBudgetAlert({ ...base, spentUsd: 85, lastNotifiedThreshold: 80 })).toBeNull();
  });

  it('still escalates to 100 after an 80 notification', () => {
    expect(evaluateBudgetAlert({ ...base, spentUsd: 100, lastNotifiedThreshold: 80 })).toBe(100);
  });

  it('respects notifyAt80=false', () => {
    expect(evaluateBudgetAlert({ ...base, spentUsd: 85, notifyAt80: false })).toBeNull();
  });

  it('returns null for a non-positive cap', () => {
    expect(evaluateBudgetAlert({ ...base, capUsd: 0, spentUsd: 5 })).toBeNull();
  });
});

describe('periodStart', () => {
  const now = new Date('2024-06-15T13:45:30Z');

  it('returns the UTC start of the day for DAILY', () => {
    expect(periodStart('DAILY', now).toISOString()).toBe('2024-06-15T00:00:00.000Z');
  });

  it('returns the UTC start of the month for MONTHLY', () => {
    expect(periodStart('MONTHLY', now).toISOString()).toBe('2024-06-01T00:00:00.000Z');
  });
});

describe('summarizeUsage', () => {
  const rows: UsageRow[] = [
    { provider: 'openai', model: 'gpt-4o', totalTokens: 100, costUsd: 0.1 },
    { provider: 'openai', model: 'gpt-4o-mini', totalTokens: 50, costUsd: 0.01 },
    { provider: 'anthropic', model: 'claude-3-5-sonnet', totalTokens: 200, costUsd: null },
  ];

  it('aggregates totals and groups by provider and model', () => {
    const summary = summarizeUsage(rows);
    expect(summary.requestCount).toBe(3);
    expect(summary.totalTokens).toBe(350);
    expect(summary.totalCostUsd).toBeCloseTo(0.11, 8);
    expect(summary.byProvider.openai?.requests).toBe(2);
    expect(summary.byProvider.openai?.tokens).toBe(150);
    expect(summary.byProvider.anthropic?.tokens).toBe(200);
    expect(summary.byModel['gpt-4o']?.costUsd).toBeCloseTo(0.1, 8);
  });

  it('treats null cost as zero', () => {
    const summary = summarizeUsage([{ provider: 'x', model: 'm', totalTokens: 10, costUsd: null }]);
    expect(summary.totalCostUsd).toBe(0);
  });
});
