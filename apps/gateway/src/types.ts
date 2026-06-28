import type { KeyVault, EncryptedRecord } from '@uag/crypto';
import type { AdapterConfig, ProviderAdapter } from '@uag/providers';
import type { ProviderId, TokenUsage, VirtualKeyRecord } from '@uag/shared';

/**
 * A stored provider credential. The secret lives only in `encrypted`
 * (AES-256-GCM envelope ciphertext); it is decrypted on demand by the KeyVault.
 */
export interface CredentialRecord {
  id: string;
  provider: ProviderId;
  baseUrl?: string;
  encrypted: EncryptedRecord;
  /** AAD bound at encryption time (e.g. "credential:<id>"). */
  aad?: string;
}

export interface VirtualKeyStore {
  findByHash(hash: string): Promise<VirtualKeyRecord | null>;
  addSpend(keyId: string, costUsd: number): Promise<void>;
  touchLastUsed(keyId: string, at: Date): Promise<void>;
}

export interface CredentialStore {
  findById(id: string): Promise<CredentialRecord | null>;
}

export interface UsageEvent {
  virtualKeyId: string;
  provider: ProviderId;
  model: string;
  usage: TokenUsage;
  /** Null when the model's pricing is unknown. */
  costUsd: number | null;
  latencyMs: number;
  statusCode: number;
}

export interface UsageRecorder {
  record(event: UsageEvent): Promise<void>;
}

export interface AuditEvent {
  action: string;
  virtualKeyId?: string;
  credentialId?: string;
  provider?: ProviderId;
  endpoint?: string;
  success: boolean;
  detail?: string;
  ipAddress?: string;
}

export interface AuditLogger {
  log(event: AuditEvent): Promise<void>;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string, limit: number, windowSeconds: number): RateLimitResult;
}

export interface GatewayDeps {
  keyStore: VirtualKeyStore;
  credentialStore: CredentialStore;
  usageRecorder: UsageRecorder;
  auditLogger: AuditLogger;
  keyVault: KeyVault;
  rateLimiter: RateLimiter;
  createAdapter: (provider: ProviderId, config: AdapterConfig) => ProviderAdapter;
  perKeyLimit?: number;
  perIpLimit?: number;
  rateWindowSeconds?: number;
  now?: () => Date;
}
