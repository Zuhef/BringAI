import type { PrismaClient } from '@uag/db';

export interface UsageRow {
  provider: string;
  model: string;
  totalTokens: number;
  costUsd: number | null;
}

export interface GroupTotals {
  requests: number;
  tokens: number;
  costUsd: number;
}

export interface UsageSummary {
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  byProvider: Record<string, GroupTotals>;
  byModel: Record<string, GroupTotals>;
}

function addTo(
  group: Record<string, GroupTotals>,
  key: string,
  tokens: number,
  cost: number,
): void {
  const current = group[key] ?? { requests: 0, tokens: 0, costUsd: 0 };
  current.requests += 1;
  current.tokens += tokens;
  current.costUsd += cost;
  group[key] = current;
}

/** Pure: roll up usage rows into totals by provider and model. */
export function summarizeUsage(rows: readonly UsageRow[]): UsageSummary {
  const summary: UsageSummary = {
    requestCount: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    byProvider: {},
    byModel: {},
  };
  for (const row of rows) {
    const cost = row.costUsd ?? 0;
    summary.requestCount += 1;
    summary.totalTokens += row.totalTokens;
    summary.totalCostUsd += cost;
    addTo(summary.byProvider, row.provider, row.totalTokens, cost);
    addTo(summary.byModel, row.model, row.totalTokens, cost);
  }
  return summary;
}

/** Fetch usage since `since` and return a rolled-up summary. */
export async function computeUsageSummary(
  prisma: PrismaClient,
  since: Date,
): Promise<UsageSummary> {
  const rows = await prisma.usageRecord.findMany({
    where: { createdAt: { gte: since } },
    select: { provider: true, model: true, totalTokens: true, costUsd: true },
  });
  return summarizeUsage(
    rows.map((row) => ({
      provider: row.provider,
      model: row.model,
      totalTokens: row.totalTokens,
      costUsd: row.costUsd === null ? null : Number(row.costUsd),
    })),
  );
}
