import { PrismaClient } from '@prisma/client';

export * from '@prisma/client';

let client: PrismaClient | null = null;

/**
 * Lazily-instantiated shared Prisma client (created on first use). Apps import
 * this rather than constructing their own client, so connection pooling is
 * shared within a process.
 */
export function getPrismaClient(): PrismaClient {
  if (client === null) {
    client = new PrismaClient();
  }
  return client;
}
