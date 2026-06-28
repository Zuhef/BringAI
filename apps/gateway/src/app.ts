import { Readable } from 'node:stream';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import {
  AppError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
  assertKeyActive,
  assertModelAllowed,
  assertWithinSpendCap,
  chatCompletionRequestSchema,
  hashVirtualKey,
} from '@uag/shared';
import type { ChatCompletionRequest, TokenUsage, VirtualKeyRecord } from '@uag/shared';
import type { ProviderAdapter } from '@uag/providers';
import type { CredentialRecord, GatewayDeps } from './types';
import { resolveCredentialForModel } from './resolve';
import { registerSecurityHeaders } from './security';

const EMPTY_USAGE: TokenUsage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };

export interface BuildAppOptions {
  logger?: FastifyServerOptions['logger'];
}

function extractBearer(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  return token !== undefined && token.length > 0 ? token : null;
}

function codeOf(error: unknown): string {
  return error instanceof AppError ? error.code : 'INTERNAL';
}

function sendAppError(reply: FastifyReply, error: unknown): FastifyReply {
  if (error instanceof RateLimitError) {
    reply.header('retry-after', String(error.retryAfterSeconds));
  }
  if (error instanceof AppError) {
    return reply.code(error.statusCode).send(error.toClientBody());
  }
  return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Internal server error' } });
}

function sendUnauthorized(reply: FastifyReply): FastifyReply {
  reply.header('www-authenticate', 'Bearer');
  const error = new UnauthorizedError();
  return reply.code(error.statusCode).send(error.toClientBody());
}

/**
 * Build the gateway Fastify app from injected dependencies. All persistence,
 * crypto, rate limiting, and provider construction are passed in, so the app is
 * fully testable in-process with in-memory fakes and a mock adapter.
 */
export function buildApp(deps: GatewayDeps, options: BuildAppOptions = {}): FastifyInstance {
  const now = deps.now ?? ((): Date => new Date());
  const perKeyLimit = deps.perKeyLimit ?? 60;
  const perIpLimit = deps.perIpLimit ?? 120;
  const windowSeconds = deps.rateWindowSeconds ?? 60;

  const app = Fastify({
    logger:
      options.logger ??
      ({
        level: process.env.LOG_LEVEL ?? 'info',
        // Never log secrets (§7).
        redact: {
          paths: ['req.headers.authorization', 'req.headers.cookie', 'headers.authorization'],
          censor: '[REDACTED]',
        },
      } as FastifyServerOptions['logger']),
  });

  registerSecurityHeaders(app);

  app.get('/healthz', async () => ({ status: 'ok' }));

  async function authenticate(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<VirtualKeyRecord | null> {
    const token = extractBearer(request.headers.authorization);
    if (token === null) {
      sendUnauthorized(reply);
      return null;
    }
    const key = await deps.keyStore.findByHash(hashVirtualKey(token));
    if (key === null) {
      sendUnauthorized(reply);
      return null;
    }
    try {
      assertKeyActive(key, now());
    } catch (error) {
      sendAppError(reply, error);
      return null;
    }

    const perKey = deps.rateLimiter.check(`key:${key.id}`, perKeyLimit, windowSeconds);
    const perIp = deps.rateLimiter.check(`ip:${request.ip}`, perIpLimit, windowSeconds);
    if (!perKey.allowed || !perIp.allowed) {
      sendAppError(
        reply,
        new RateLimitError(Math.max(perKey.retryAfterSeconds, perIp.retryAfterSeconds)),
      );
      return null;
    }
    return key;
  }

  async function finalizeUsage(
    key: VirtualKeyRecord,
    credential: CredentialRecord,
    model: string,
    usage: TokenUsage,
    costUsd: number | null,
    statusCode: number,
    latencyMs: number,
    ip: string,
    success: boolean,
  ): Promise<void> {
    await deps.usageRecorder.record({
      virtualKeyId: key.id,
      provider: credential.provider,
      model,
      usage,
      costUsd,
      latencyMs,
      statusCode,
    });
    if (success && costUsd !== null && costUsd > 0) {
      await deps.keyStore.addSpend(key.id, costUsd);
    }
    await deps.keyStore.touchLastUsed(key.id, now());
    await deps.auditLogger.log({
      action: 'virtualkey.use',
      virtualKeyId: key.id,
      credentialId: credential.id,
      provider: credential.provider,
      endpoint: '/v1/chat/completions',
      success,
      ipAddress: ip,
    });
  }

  function createSseStream(
    adapter: ProviderAdapter,
    body: ChatCompletionRequest,
    key: VirtualKeyRecord,
    credential: CredentialRecord,
    ip: string,
    startedAt: number,
  ): Readable {
    async function* generate(): AsyncGenerator<string> {
      let usage: TokenUsage = EMPTY_USAGE;
      let model = body.model;
      let success = true;
      let statusCode = 200;
      try {
        for await (const chunk of adapter.streamChat(body)) {
          model = chunk.model;
          if (chunk.usage) usage = chunk.usage;
          yield `data: ${JSON.stringify(chunk)}\n\n`;
        }
      } catch (error) {
        success = false;
        statusCode = error instanceof AppError ? error.statusCode : 502;
        yield `data: ${JSON.stringify({ error: { code: codeOf(error), message: 'Upstream provider error' } })}\n\n`;
      }
      yield 'data: [DONE]\n\n';
      const cost = success ? adapter.estimateCost(model, usage) : null;
      await finalizeUsage(
        key,
        credential,
        model,
        usage,
        cost?.totalCost ?? null,
        statusCode,
        Date.now() - startedAt,
        ip,
        success,
      );
    }
    return Readable.from(generate());
  }

  app.post('/v1/chat/completions', async (request, reply) => {
    const startedAt = Date.now();
    const key = await authenticate(request, reply);
    if (key === null) return reply;

    const parsed = chatCompletionRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendAppError(reply, new ValidationError('Invalid chat completion request'));
    }
    const body = parsed.data as ChatCompletionRequest;

    // Enforce model allow-list and spend cap BEFORE any upstream call (§6.3).
    try {
      assertModelAllowed(key, body.model);
      assertWithinSpendCap(key, 0);
    } catch (error) {
      await deps.auditLogger.log({
        action: 'virtualkey.use',
        virtualKeyId: key.id,
        endpoint: '/v1/chat/completions',
        success: false,
        detail: codeOf(error),
        ipAddress: request.ip,
      });
      return sendAppError(reply, error);
    }

    // Resolve the underlying credential and decrypt it (audited).
    let credential: CredentialRecord;
    let apiKey: string;
    try {
      credential = await resolveCredentialForModel(deps.credentialStore, key, body.model);
      apiKey = deps.keyVault.decrypt(credential.encrypted, credential.aad);
    } catch (error) {
      await deps.auditLogger.log({
        action: 'credential.decrypt',
        virtualKeyId: key.id,
        endpoint: '/v1/chat/completions',
        success: false,
        detail: codeOf(error),
        ipAddress: request.ip,
      });
      return sendAppError(reply, error);
    }
    await deps.auditLogger.log({
      action: 'credential.decrypt',
      virtualKeyId: key.id,
      credentialId: credential.id,
      provider: credential.provider,
      endpoint: '/v1/chat/completions',
      success: true,
      ipAddress: request.ip,
    });

    const adapter = deps.createAdapter(credential.provider, {
      apiKey,
      ...(credential.baseUrl !== undefined ? { baseUrl: credential.baseUrl } : {}),
    });

    if (body.stream === true) {
      reply.header('content-type', 'text/event-stream');
      reply.header('cache-control', 'no-cache');
      reply.header('connection', 'keep-alive');
      return reply.send(createSseStream(adapter, body, key, credential, request.ip, startedAt));
    }

    try {
      const response = await adapter.sendChat(body);
      const cost = adapter.estimateCost(response.model, response.usage);
      await finalizeUsage(
        key,
        credential,
        response.model,
        response.usage,
        cost?.totalCost ?? null,
        200,
        Date.now() - startedAt,
        request.ip,
        true,
      );
      return reply.code(200).send(response);
    } catch (error) {
      const statusCode = error instanceof AppError ? error.statusCode : 502;
      await finalizeUsage(
        key,
        credential,
        body.model,
        EMPTY_USAGE,
        null,
        statusCode,
        Date.now() - startedAt,
        request.ip,
        false,
      );
      return sendAppError(reply, error);
    }
  });

  app.get('/v1/models', async (request, reply) => {
    const key = await authenticate(request, reply);
    if (key === null) return reply;

    const seen = new Set<string>();
    const data: Array<{ id: string; object: 'model'; owned_by: string }> = [];
    for (const credentialId of key.credentialIds) {
      const credential = await deps.credentialStore.findById(credentialId);
      if (credential === null) continue;
      try {
        const apiKey = deps.keyVault.decrypt(credential.encrypted, credential.aad);
        const adapter = deps.createAdapter(credential.provider, {
          apiKey,
          ...(credential.baseUrl !== undefined ? { baseUrl: credential.baseUrl } : {}),
        });
        const models = await adapter.listModels();
        for (const model of models) {
          if (key.allowedModels !== null && !key.allowedModels.includes(model.id)) continue;
          if (seen.has(model.id)) continue;
          seen.add(model.id);
          data.push({ id: model.id, object: 'model', owned_by: model.provider });
        }
      } catch (error) {
        // A single provider failing must not break the whole listing — record and continue.
        await deps.auditLogger.log({
          action: 'models.list',
          virtualKeyId: key.id,
          credentialId: credential.id,
          provider: credential.provider,
          success: false,
          detail: codeOf(error),
          ipAddress: request.ip,
        });
      }
    }
    return reply.code(200).send({ object: 'list', data });
  });

  return app;
}
