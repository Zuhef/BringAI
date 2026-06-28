import { ProviderError, assertPublicUrl } from '@uag/shared';
import type { CostBreakdown, ProviderId, TokenUsage } from '@uag/shared';
import type { AdapterConfig, AdapterSsrfOptions, FetchLike, ProviderAdapter } from './types';
import { calculateCost } from './pricing';
import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ModelInfo,
} from '@uag/shared';

type HttpMethod = 'GET' | 'POST';

/**
 * Shared adapter base: holds the BYOK key in memory, resolves and SSRF-validates
 * any user-configured base URL, applies a request timeout, and normalizes HTTP
 * errors to {@link ProviderError}. Subclasses implement provider-specific
 * request building and response normalization.
 */
export abstract class BaseAdapter implements ProviderAdapter {
  abstract readonly id: ProviderId;
  protected abstract readonly defaultBaseUrl: string;

  protected readonly apiKey: string;
  protected readonly fetchImpl: FetchLike;
  protected readonly timeoutMs: number;
  readonly #configuredBaseUrl: string | undefined;
  readonly #ssrf: AdapterSsrfOptions | undefined;

  constructor(config: AdapterConfig) {
    if (config.apiKey === undefined || config.apiKey.trim() === '') {
      throw new ProviderError('Provider API key is missing', undefined, true);
    }
    this.apiKey = config.apiKey;
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch;
    this.timeoutMs = config.timeoutMs ?? 60_000;
    this.#configuredBaseUrl = config.baseUrl;
    this.#ssrf = config.ssrf;
  }

  abstract sendChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<ChatCompletionResponse>;
  abstract streamChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ChatCompletionChunk>;
  abstract listModels(signal?: AbortSignal): Promise<ModelInfo[]>;

  estimateCost(model: string, usage: TokenUsage): CostBreakdown | null {
    return calculateCost(model, usage);
  }

  /** Provider-specific auth headers (never logged). */
  protected abstract authHeaders(): Record<string, string>;

  protected async resolveBaseUrl(): Promise<string> {
    if (this.#configuredBaseUrl === undefined) return this.defaultBaseUrl;
    // A user-configured base URL is untrusted: validate against SSRF before use.
    await assertPublicUrl(this.#configuredBaseUrl, {
      allowHosts: this.#ssrf?.allowHosts,
      resolver: this.#ssrf?.resolver,
    });
    return this.#configuredBaseUrl.replace(/\/+$/, '');
  }

  protected async fetchRaw(
    method: HttpMethod,
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<Response> {
    const base = await this.resolveBaseUrl();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = { ...this.authHeaders() };
      const init: RequestInit = {
        method,
        headers,
        signal: AbortSignal.any(signal ? [signal, controller.signal] : [controller.signal]),
      };
      if (body !== undefined) {
        headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      return await this.fetchImpl(`${base}${path}`, init);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      // Network/abort failure — rethrow as a normalized error (no secrets, but logged upstream).
      throw new ProviderError(`Network error contacting ${this.id}`);
    } finally {
      clearTimeout(timer);
    }
  }

  protected async parseJson<T>(response: Response): Promise<T> {
    if (!response.ok) await this.throwHttp(response);
    return (await response.json()) as T;
  }

  protected async throwHttp(response: Response): Promise<never> {
    const isAuth = response.status === 401 || response.status === 403;
    // Drain the body so the socket can be reused; we intentionally do not echo
    // provider error text to clients to avoid leaking anything sensitive.
    try {
      await response.text();
    } catch {
      // ignore drain failure
    }
    throw new ProviderError(
      `${this.id} API returned status ${response.status}`,
      response.status,
      isAuth,
    );
  }
}
