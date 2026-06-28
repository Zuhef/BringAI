import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatCompletionResponse,
  CostBreakdown,
  ModelInfo,
  ProviderId,
  TokenUsage,
} from '@uag/shared';

/** The global `fetch` signature, injectable for deterministic tests. */
export type FetchLike = typeof globalThis.fetch;

export interface AdapterSsrfOptions {
  /** Exact hostnames allowed for a user-configured base URL. */
  allowHosts?: readonly string[];
  /** Injectable DNS resolver (tests/airgap). */
  resolver?: (hostname: string) => Promise<string[]>;
}

export interface AdapterConfig {
  /** Provider API key (BYOK). Never logged. */
  apiKey: string;
  /** Optional override base URL (validated for SSRF when the provider allows it). */
  baseUrl?: string;
  /** Injectable fetch implementation; defaults to global fetch. */
  fetchImpl?: FetchLike;
  /** SSRF options applied to user-configured base URLs. */
  ssrf?: AdapterSsrfOptions;
  /** Request timeout in milliseconds (default 60000). */
  timeoutMs?: number;
}

/**
 * The common interface every provider adapter implements. This is the extension
 * point for adding a new provider: implement these four methods against the
 * provider's native API and normalize to the OpenAI-compatible shapes.
 */
export interface ProviderAdapter {
  readonly id: ProviderId;

  /** Non-streaming chat completion, normalized to OpenAI shape. */
  sendChat(request: ChatCompletionRequest, signal?: AbortSignal): Promise<ChatCompletionResponse>;

  /** Streaming chat completion, yielding OpenAI-compatible chunks. */
  streamChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ChatCompletionChunk>;

  /** List models available for the configured credential. */
  listModels(signal?: AbortSignal): Promise<ModelInfo[]>;

  /**
   * Compute cost for a usage record from the published pricing table.
   * Returns `null` when the model's pricing is unknown — never a fabricated 0.
   */
  estimateCost(model: string, usage: TokenUsage): CostBreakdown | null;
}
