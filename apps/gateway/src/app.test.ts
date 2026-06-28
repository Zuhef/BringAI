import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { KeyVault } from '@uag/crypto';
import { mintVirtualKey, type VirtualKeyRecord } from '@uag/shared';
import { calculateCost } from '@uag/providers';
import type { AdapterConfig, ProviderAdapter } from '@uag/providers';
import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatCompletionResponse,
  CostBreakdown,
  ModelInfo,
  ProviderId,
  TokenUsage,
} from '@uag/shared';
import { buildApp } from './app';
import { TokenBucketRateLimiter } from './rate-limit';
import {
  InMemoryAuditLogger,
  InMemoryCredentialStore,
  InMemoryUsageRecorder,
  InMemoryVirtualKeyStore,
} from './stores';

const FAKE_PROVIDER_KEY = 'sk-fake-openai-key-value';

class MockAdapter implements ProviderAdapter {
  readonly id: ProviderId;
  constructor(id: ProviderId) {
    this.id = id;
  }
  async sendChat(request: ChatCompletionRequest): Promise<ChatCompletionResponse> {
    return {
      id: 'chatcmpl-mock',
      object: 'chat.completion',
      created: 1_700_000_000,
      model: request.model,
      choices: [
        { index: 0, message: { role: 'assistant', content: 'mock reply' }, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    };
  }
  async *streamChat(request: ChatCompletionRequest): AsyncIterable<ChatCompletionChunk> {
    yield {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: request.model,
      choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }],
    };
    yield {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: request.model,
      choices: [{ index: 0, delta: { content: 'mock' }, finish_reason: null }],
    };
    yield {
      id: 'c',
      object: 'chat.completion.chunk',
      created: 1,
      model: request.model,
      choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    };
  }
  async listModels(): Promise<ModelInfo[]> {
    return [{ id: this.id === 'openai' ? 'gpt-4o' : 'claude-3-5-sonnet', provider: this.id }];
  }
  estimateCost(model: string, usage: TokenUsage): CostBreakdown | null {
    return calculateCost(model, usage);
  }
}

interface Harness {
  app: ReturnType<typeof buildApp>;
  token: string;
  usage: InMemoryUsageRecorder;
  audit: InMemoryAuditLogger;
  capturedApiKey: () => string | undefined;
  createCalls: () => number;
}

function harness(
  opts: { key?: Partial<VirtualKeyRecord>; perKeyLimit?: number; perIpLimit?: number } = {},
): Harness {
  const keyVault = new KeyVault(randomBytes(32));
  const credentialStore = new InMemoryCredentialStore();
  const keyStore = new InMemoryVirtualKeyStore();
  const usage = new InMemoryUsageRecorder();
  const audit = new InMemoryAuditLogger();

  credentialStore.add({
    id: 'cred_1',
    provider: 'openai',
    encrypted: keyVault.encrypt(FAKE_PROVIDER_KEY, 'credential:cred_1'),
    aad: 'credential:cred_1',
  });

  const minted = mintVirtualKey('live');
  keyStore.add({
    id: 'vk_1',
    hash: minted.hash,
    status: 'active',
    spendCapUsd: null,
    spentUsd: 0,
    expiresAt: null,
    allowedModels: null,
    credentialIds: ['cred_1'],
    ...opts.key,
  });

  let captured: string | undefined;
  let calls = 0;
  const createAdapter = (provider: ProviderId, config: AdapterConfig): ProviderAdapter => {
    calls += 1;
    captured = config.apiKey;
    return new MockAdapter(provider);
  };

  const app = buildApp(
    {
      keyStore,
      credentialStore,
      usageRecorder: usage,
      auditLogger: audit,
      keyVault,
      rateLimiter: new TokenBucketRateLimiter(),
      createAdapter,
      perKeyLimit: opts.perKeyLimit ?? 100,
      perIpLimit: opts.perIpLimit ?? 100,
      rateWindowSeconds: 60,
    },
    { logger: false },
  );

  return {
    app,
    token: minted.plaintext,
    usage,
    audit,
    capturedApiKey: () => captured,
    createCalls: () => calls,
  };
}

function chatPayload(model = 'gpt-4o-mini', stream = false) {
  return { model, messages: [{ role: 'user', content: 'hi' }], stream };
}

describe('GET /healthz', () => {
  it('returns ok', async () => {
    const { app } = harness();
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    await app.close();
  });
});

describe('POST /v1/chat/completions — success path', () => {
  it('decrypts the credential, calls the adapter, returns OpenAI shape, records usage + audit', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
      payload: chatPayload(),
    });

    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.object).toBe('chat.completion');
    expect(json.choices[0].message.content).toBe('mock reply');
    expect(json.usage.total_tokens).toBe(30);

    // Proves the envelope-encrypted credential was decrypted end-to-end.
    expect(h.capturedApiKey()).toBe(FAKE_PROVIDER_KEY);

    expect(h.usage.events).toHaveLength(1);
    expect(h.usage.events[0]?.usage.total_tokens).toBe(30);
    expect(h.usage.events[0]?.costUsd).toBeGreaterThan(0);
    expect(h.usage.events[0]?.statusCode).toBe(200);

    expect(h.audit.events.some((e) => e.action === 'credential.decrypt' && e.success)).toBe(true);
    expect(h.audit.events.some((e) => e.action === 'virtualkey.use' && e.success)).toBe(true);

    // Security headers present.
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    await h.app.close();
  });
});

describe('POST /v1/chat/completions — auth', () => {
  it('rejects a missing Authorization header with 401', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { 'content-type': 'application/json' },
      payload: chatPayload(),
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Bearer');
    await h.app.close();
  });

  it('rejects an unknown key with 401', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: {
        authorization: 'Bearer uag_live_not_a_real_key',
        'content-type': 'application/json',
      },
      payload: chatPayload(),
    });
    expect(res.statusCode).toBe(401);
    await h.app.close();
  });

  it('rejects an expired key with 401 KEY_EXPIRED', async () => {
    const h = harness({ key: { expiresAt: new Date(Date.now() - 60_000) } });
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
      payload: chatPayload(),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('KEY_EXPIRED');
    await h.app.close();
  });

  it('rejects a revoked key with 401 KEY_INACTIVE', async () => {
    const h = harness({ key: { status: 'revoked' } });
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
      payload: chatPayload(),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('KEY_INACTIVE');
    await h.app.close();
  });
});

describe('POST /v1/chat/completions — enforcement before upstream', () => {
  it('rejects with 402 when the spend cap is reached and never calls the adapter', async () => {
    const h = harness({ key: { spendCapUsd: 1, spentUsd: 1 } });
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
      payload: chatPayload(),
    });
    expect(res.statusCode).toBe(402);
    expect(res.json().error.code).toBe('SPEND_CAP_EXCEEDED');
    expect(h.createCalls()).toBe(0); // adapter never constructed/called
    expect(h.usage.events).toHaveLength(0);
    await h.app.close();
  });

  it('rejects with 403 when the model is not in the allow-list', async () => {
    const h = harness({ key: { allowedModels: ['claude-3-opus'] } });
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
      payload: chatPayload('gpt-4o-mini'),
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('FORBIDDEN');
    expect(h.createCalls()).toBe(0);
    await h.app.close();
  });
});

describe('POST /v1/chat/completions — rate limiting', () => {
  it('returns 429 with Retry-After once the per-key limit is exceeded', async () => {
    const h = harness({ perKeyLimit: 2 });
    const send = () =>
      h.app.inject({
        method: 'POST',
        url: '/v1/chat/completions',
        headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
        payload: chatPayload(),
      });
    expect((await send()).statusCode).toBe(200);
    expect((await send()).statusCode).toBe(200);
    const limited = await send();
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.json().error.code).toBe('RATE_LIMITED');
    await h.app.close();
  });
});

describe('GET /v1/models', () => {
  it('lists models for the key credentials', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/models',
      headers: { authorization: `Bearer ${h.token}` },
    });
    expect(res.statusCode).toBe(200);
    const json = res.json();
    expect(json.object).toBe('list');
    expect(json.data.some((m: { id: string }) => m.id === 'gpt-4o')).toBe(true);
    await h.app.close();
  });
});

describe('POST /v1/chat/completions — streaming', () => {
  it('streams OpenAI-compatible SSE chunks and records usage after completion', async () => {
    const h = harness();
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/chat/completions',
      headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
      payload: chatPayload('gpt-4o-mini', true),
    });

    expect(res.statusCode).toBe(200);
    expect(String(res.headers['content-type'])).toContain('text/event-stream');
    expect(res.body).toContain('data: ');
    expect(res.body).toContain('"content":"mock"');
    expect(res.body.trimEnd().endsWith('data: [DONE]')).toBe(true);

    expect(h.usage.events).toHaveLength(1);
    expect(h.usage.events[0]?.usage.total_tokens).toBe(30);
    await h.app.close();
  });
});
