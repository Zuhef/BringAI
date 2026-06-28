import type { PrismaClient } from '@uag/db';

export type BudgetPeriod = 'DAILY' | 'MONTHLY';
export type AlertThreshold = 80 | 100;

export interface BudgetEvaluation {
  spentUsd: number;
  capUsd: number;
  notifyAt80: boolean;
  notifyAt100: boolean;
  /** Highest threshold already notified in the current period (0 = none). */
  lastNotifiedThreshold: 0 | 80 | 100;
}

/** Pure: the threshold to fire now, or null if none should fire. */
export function evaluateBudgetAlert(evaluation: BudgetEvaluation): AlertThreshold | null {
  if (evaluation.capUsd <= 0) return null;
  const pct = (evaluation.spentUsd / evaluation.capUsd) * 100;
  if (evaluation.notifyAt100 && pct >= 100 && evaluation.lastNotifiedThreshold < 100) return 100;
  if (evaluation.notifyAt80 && pct >= 80 && evaluation.lastNotifiedThreshold < 80) return 80;
  return null;
}

/** Pure: UTC start of the current daily or monthly period. */
export function periodStart(period: BudgetPeriod, now: Date): Date {
  if (period === 'DAILY') {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface BudgetNotification {
  ownerUserId: string | null;
  orgId: string | null;
  period: BudgetPeriod;
  threshold: AlertThreshold;
  spentUsd: number;
  capUsd: number;
}

export interface Notifier {
  notify(notification: BudgetNotification): Promise<void>;
}

/**
 * Default notifier — logs to the worker console. Production deployments inject
 * an SMTP/webhook notifier implementing the same interface.
 */
export class ConsoleNotifier implements Notifier {
  async notify(notification: BudgetNotification): Promise<void> {
    console.warn(
      `[budget] ${notification.threshold}% of ${notification.period} cap reached: ` +
        `$${notification.spentUsd.toFixed(2)} / $${notification.capUsd.toFixed(2)}`,
    );
  }
}

/**
 * Evaluate every configured budget alert against current-period spend and
 * notify once per period at the first crossed threshold. Returns the number of
 * notifications sent.
 */
export async function runBudgetAlerts(
  prisma: PrismaClient,
  notifier: Notifier,
  now: Date = new Date(),
): Promise<number> {
  const alerts = await prisma.budgetAlert.findMany();
  let sent = 0;
  for (const alert of alerts) {
    const start = periodStart(alert.period, now);
    const aggregate = await prisma.usageRecord.aggregate({
      _sum: { costUsd: true },
      where: {
        createdAt: { gte: start },
        userId: alert.userId ?? undefined,
        orgId: alert.orgId ?? undefined,
      },
    });
    const spentUsd = aggregate._sum.costUsd === null ? 0 : Number(aggregate._sum.costUsd);
    const capUsd = Number(alert.capUsd);
    const notifiedThisPeriod = alert.lastNotifiedAt !== null && alert.lastNotifiedAt >= start;

    const threshold = evaluateBudgetAlert({
      spentUsd,
      capUsd,
      notifyAt80: alert.notifyAt80,
      notifyAt100: alert.notifyAt100,
      lastNotifiedThreshold: notifiedThisPeriod ? 100 : 0,
    });

    if (threshold !== null) {
      await notifier.notify({
        ownerUserId: alert.userId,
        orgId: alert.orgId,
        period: alert.period,
        threshold,
        spentUsd,
        capUsd,
      });
      await prisma.budgetAlert.update({ where: { id: alert.id }, data: { lastNotifiedAt: now } });
      sent += 1;
    }
  }
  return sent;
}
