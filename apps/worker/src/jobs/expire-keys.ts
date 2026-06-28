import type { PrismaClient } from '@uag/db';

export interface ExpirableKey {
  id: string;
  status: 'active' | 'revoked';
  expiresAt: Date | null;
}

/** Pure: ids of keys that are active and past their expiry at `now`. */
export function selectExpiredKeyIds(keys: readonly ExpirableKey[], now: Date): string[] {
  return keys
    .filter(
      (key) =>
        key.status === 'active' &&
        key.expiresAt !== null &&
        key.expiresAt.getTime() <= now.getTime(),
    )
    .map((key) => key.id);
}

/** Revoke all active virtual keys whose expiry has passed. Returns the count revoked. */
export async function sweepExpiredKeys(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<number> {
  const result = await prisma.virtualKey.updateMany({
    where: { status: 'ACTIVE', expiresAt: { not: null, lte: now } },
    data: { status: 'REVOKED' },
  });
  return result.count;
}
