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
 * In-memory reference implementations of the gateway's persistence interfaces.
 *
 * These are real, working stores — used for tests and for an ephemeral /
 * air-gapped single-process deployment. For durable storage, a Postgres-backed
 * implementation of these same interfaces (using `@uag/db`) is the next step;
 * the gateway code does not change.
 */
export class InMemoryVirtualKeyStore implements VirtualKeyStore {
  readonly #byHash = new Map<string, VirtualKeyRecord>();

  add(record: VirtualKeyRecord): void {
    this.#byHash.set(record.hash, record);
  }

  async findByHash(hash: string): Promise<VirtualKeyRecord | null> {
    return this.#byHash.get(hash) ?? null;
  }

  async addSpend(keyId: string, costUsd: number): Promise<void> {
    for (const record of this.#byHash.values()) {
      if (record.id === keyId) record.spentUsd += costUsd;
    }
  }

  async touchLastUsed(_keyId: string, _at: Date): Promise<void> {
    // No-op for the in-memory store; the Postgres store updates VirtualKey.lastUsedAt.
  }
}

export class InMemoryCredentialStore implements CredentialStore {
  readonly #byId = new Map<string, CredentialRecord>();

  add(record: CredentialRecord): void {
    this.#byId.set(record.id, record);
  }

  async findById(id: string): Promise<CredentialRecord | null> {
    return this.#byId.get(id) ?? null;
  }
}

export class InMemoryUsageRecorder implements UsageRecorder {
  readonly events: UsageEvent[] = [];

  async record(event: UsageEvent): Promise<void> {
    this.events.push(event);
  }
}

export class InMemoryAuditLogger implements AuditLogger {
  readonly events: AuditEvent[] = [];

  async log(event: AuditEvent): Promise<void> {
    this.events.push(event);
  }
}
