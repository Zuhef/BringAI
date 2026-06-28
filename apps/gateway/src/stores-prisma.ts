import type { PrismaClient } from '@uag/db';
import type { EncryptedRecord } from '@uag/crypto';
import { isProviderId } from '@uag/shared';
import type { VirtualKeyRecord } from '@uag/shared';
import type {
  AuditEvent,
  AuditLogger,
  CredentialRecord,
  CredentialStore,
  UsageEvent,
  UsageRecorder,
  VirtualKeyStore,
} from './types';

/**
 * Postgres-backed implementations of the gateway's persistence interfaces,
 * using the shared Prisma client (`@uag/db`). These are the durable
 * counterparts to the in-memory stores; the gateway app code is unchanged.
 */
export class PrismaVirtualKeyStore implements VirtualKeyStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findByHash(hash: string): Promise<VirtualKeyRecord | null> {
    const row = await this.prisma.virtualKey.findUnique({
      where: { hash },
      include: { credentials: true },
    });
    if (row === null) return null;
    return {
      id: row.id,
      hash: row.hash,
      status: row.status === 'REVOKED' ? 'revoked' : 'active',
      spendCapUsd: row.spendCapUsd === null ? null : Number(row.spendCapUsd),
      spentUsd: Number(row.spentUsd),
      expiresAt: row.expiresAt,
      allowedModels: row.allowedModels.length > 0 ? row.allowedModels : null,
      credentialIds: row.credentials.map((link) => link.credentialId),
    };
  }

  async addSpend(keyId: string, costUsd: number): Promise<void> {
    await this.prisma.virtualKey.update({
      where: { id: keyId },
      data: { spentUsd: { increment: costUsd } },
    });
  }

  async touchLastUsed(keyId: string, at: Date): Promise<void> {
    await this.prisma.virtualKey.update({ where: { id: keyId }, data: { lastUsedAt: at } });
  }
}

export class PrismaCredentialStore implements CredentialStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<CredentialRecord | null> {
    const row = await this.prisma.providerCredential.findUnique({ where: { id } });
    if (row === null || !isProviderId(row.provider)) return null;
    return {
      id: row.id,
      provider: row.provider,
      // The column always holds an EncryptedRecord written by the KeyVault.
      encrypted: row.encrypted as unknown as EncryptedRecord,
      aad: `credential:${row.id}`,
      ...(row.baseUrl !== null ? { baseUrl: row.baseUrl } : {}),
    };
  }
}

export class PrismaUsageRecorder implements UsageRecorder {
  constructor(private readonly prisma: PrismaClient) {}

  async record(event: UsageEvent): Promise<void> {
    await this.prisma.usageRecord.create({
      data: {
        virtualKeyId: event.virtualKeyId,
        provider: event.provider,
        model: event.model,
        promptTokens: event.usage.prompt_tokens,
        completionTokens: event.usage.completion_tokens,
        totalTokens: event.usage.total_tokens,
        costUsd: event.costUsd,
        latencyMs: event.latencyMs,
        statusCode: event.statusCode,
      },
    });
  }
}

export class PrismaAuditLogger implements AuditLogger {
  constructor(private readonly prisma: PrismaClient) {}

  async log(event: AuditEvent): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        action: event.action,
        virtualKeyId: event.virtualKeyId ?? null,
        credentialId: event.credentialId ?? null,
        provider: event.provider ?? null,
        endpoint: event.endpoint ?? null,
        success: event.success,
        detail: event.detail ?? null,
        ipAddress: event.ipAddress ?? null,
      },
    });
  }
}
