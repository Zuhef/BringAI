import type { ProviderId } from './constants';

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool';

export interface ChatMessage {
  role: ChatRole;
  content: string;
  name?: string;
  tool_call_id?: string;
}

/**
 * Normalized chat-completion request used internally by all adapters.
 * Mirrors the OpenAI wire shape so the gateway can accept and forward it
 * with minimal translation.
 */
export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  stop?: string | string[];
  stream?: boolean;
  n?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  user?: string;
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export type FinishReason = 'stop' | 'length' | 'content_filter' | 'tool_calls' | null;

export interface ChatCompletionChoice {
  index: number;
  message: ChatMessage;
  finish_reason: FinishReason;
}

/** OpenAI-compatible non-streaming response. */
export interface ChatCompletionResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage: TokenUsage;
}

export interface ChatCompletionChunkChoice {
  index: number;
  delta: {
    role?: ChatRole;
    content?: string;
  };
  finish_reason: FinishReason;
}

/** OpenAI-compatible streaming chunk (one SSE `data:` event). */
export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: ChatCompletionChunkChoice[];
  usage?: TokenUsage;
}

export interface ModelInfo {
  /** Provider-native model id, e.g. "gpt-4o-mini". */
  id: string;
  provider: ProviderId;
  /** Maximum context window in tokens, when known. */
  contextWindow?: number;
  /** Whether the model supports streaming. */
  supportsStreaming?: boolean;
}

export interface CostBreakdown {
  /** Cost of input/prompt tokens in USD. */
  promptCost: number;
  /** Cost of output/completion tokens in USD. */
  completionCost: number;
  /** Sum in USD. */
  totalCost: number;
  currency: 'USD';
}
