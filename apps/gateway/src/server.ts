import { KeyVault } from '@uag/crypto';
import { createAdapter } from '@uag/providers';
import { getPrismaClient } from '@uag/db';
import { buildApp } from './app';
import { TokenBucketRateLimiter } from './rate-limit';
import {
  InMemoryAuditLogger,
  InMemoryCredentialStore,
  InMemoryUsageRecorder,
  InMemoryVirtualKeyStore,
} from './stores';
import {
  PrismaAuditLogger,
  PrismaCredentialStore,
  PrismaUsageRecorder,
  PrismaVirtualKeyStore,
} from './stores-prisma';
import type {
  AuditLogger,
  CredentialStore,
  GatewayDeps,
  UsageRecorder,
  VirtualKeyStore,
} from './types';

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

interface Stores {
  keyStore: VirtualKeyStore;
  credentialStore: CredentialStore;
  usageRecorder: UsageRecorder;
  auditLogger: AuditLogger;
}

function selectStores(): { stores: Stores; persistent: boolean } {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl !== undefined && databaseUrl !== '') {
    const prisma = getPrismaClient();
    return {
      persistent: true,
      stores: {
        keyStore: new PrismaVirtualKeyStore(prisma),
        credentialStore: new PrismaCredentialStore(prisma),
        usageRecorder: new PrismaUsageRecorder(prisma),
        auditLogger: new PrismaAuditLogger(prisma),
      },
    };
  }
  return {
    persistent: false,
    stores: {
      keyStore: new InMemoryVirtualKeyStore(),
      credentialStore: new InMemoryCredentialStore(),
      usageRecorder: new InMemoryUsageRecorder(),
      auditLogger: new InMemoryAuditLogger(),
    },
  };
}

async function main(): Promise<void> {
  // Fails loudly if MASTER_ENCRYPTION_KEY is missing/weak (§7).
  const keyVault = KeyVault.fromEnv();
  const { stores, persistent } = selectStores();

  const deps: GatewayDeps = {
    ...stores,
    keyVault,
    rateLimiter: new TokenBucketRateLimiter(),
    createAdapter,
    perKeyLimit: intFromEnv('RATE_LIMIT_PER_KEY', 60),
    perIpLimit: intFromEnv('RATE_LIMIT_PER_IP', 120),
    rateWindowSeconds: intFromEnv('RATE_LIMIT_WINDOW_SECONDS', 60),
  };

  const app = buildApp(deps);
  const port = intFromEnv('GATEWAY_PORT', 8080);
  const host = process.env.GATEWAY_HOST ?? '0.0.0.0';

  if (!persistent) {
    app.log.warn(
      'DATABASE_URL not set — using IN-MEMORY stores; data is not persisted across restarts.',
    );
  }
  await app.listen({ port, host });
}

main().catch((error) => {
  console.error('Gateway failed to start:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
