import { getPrismaClient } from '@uag/db';
import { startScheduler } from './scheduler';
import { sweepExpiredKeys } from './jobs/expire-keys';
import { computeUsageSummary } from './jobs/usage-rollup';
import { ConsoleNotifier, runBudgetAlerts } from './jobs/budget-alerts';

const ONE_MINUTE = 60_000;
const ONE_DAY_MS = 24 * 60 * ONE_MINUTE;

function main(): void {
  const prisma = getPrismaClient();
  const notifier = new ConsoleNotifier();

  startScheduler([
    {
      name: 'expire-keys',
      intervalMs: ONE_MINUTE,
      run: async () => {
        const revoked = await sweepExpiredKeys(prisma);
        if (revoked > 0) console.log(`[worker] revoked ${revoked} expired virtual key(s)`);
      },
    },
    {
      name: 'budget-alerts',
      intervalMs: 5 * ONE_MINUTE,
      run: async () => {
        await runBudgetAlerts(prisma, notifier);
      },
    },
    {
      name: 'usage-rollup',
      intervalMs: 15 * ONE_MINUTE,
      run: async () => {
        const summary = await computeUsageSummary(prisma, new Date(Date.now() - ONE_DAY_MS));
        console.log(
          `[worker] last 24h: ${summary.requestCount} requests, ${summary.totalTokens} tokens, ` +
            `$${summary.totalCostUsd.toFixed(4)}`,
        );
      },
    },
  ]);

  console.log('[worker] scheduler started');
}

main();
