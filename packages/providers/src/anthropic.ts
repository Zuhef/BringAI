import { z } from 'zod';
import { ProviderError } from '@uag/shared';
import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatCompletionResponse,
  FinishReason,
  ModelInfo,
} from '@uag/shared';
import { BaseAdapter } from './base';
import { parseSseEvents } from './sse';
import { generateId, mapAnthropicStopReason, nowUnixSeconds } from './util';

const DEFAULT_MAX_TOKENS = 1024;
const ANTHROPIC_VERSION = '2023-06-01';

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AnthropicRequestBody {
  model: string;
  max_tokens: number;
  messages: AnthropicMessage[];
  system?: string;
  temperature?: number;
  top_p?: number;
  stop_sequences?: string[];
  stream?: boolean;
}

/**
 * Translate the OpenAI-shaped request into Anthropic's Messages API shape:
 * `system` messages are hoisted to the top-level `system` field, the remaining
 * messages are mapped to user/assistant turns, `stop` -> `stop_sequences`, and
 * `max_tokens` is defaulted (Anthropic requires it).
 */
export function toAnthropicRequest(
  request: ChatCompletionRequest,
  stream: boolean,
): AnthropicRequestBody {
  const systemParts: string[] = [];
  const messages: AnthropicMessage[] = [];
  for (const message of request.messages) {
    if (message.role === 'system') {
      systemParts.push(message.content);
      continue;
    }
    messages.push({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: message.content,
    });
  }

  const body: AnthropicRequestBody = {
    model: request.model,
    max_tokens: request.max_tokens ?? DEFAULT_MAX_TOKENS,
    messages,
    stream,
  };
  if (systemParts.length > 0) body.system = systemParts.join('\n\n');
  if (request.temperature !== undefined) body.temperature = request.temperature;
  if (request.top_p !== undefined) body.top_p = request.top_p;
  if (request.stop !== undefined) {
    body.stop_sequences = typeof request.stop === 'string' ? [request.stop] : request.stop;
  }
  return body;
}

const contentBlockSchema = z.object({ type: z.string(), text: z.string().optional() });
const messageResponseSchema = z.object({
  id: z.string(),
  model: z.string().optional(),
  content: z.array(contentBlockSchema),
  stop_reason: z.string().nullable().optional(),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
});

const modelsSchema = z.object({ data: z.array(z.object({ id: z.string() })) });

// Streaming event payload schemas.
const messageStartSchema = z.object({
  message: z
    .object({
      model: z.string().optional(),
      usage: z.object({ input_tokens: z.number().optional() }).optional(),
    })
    .optional(),
});
const contentDeltaSchema = z.object({
  delta: z.object({ type: z.string().optional(), text: z.string().optional() }).optional(),
});
const messageDeltaSchema = z.object({
  delta: z.object({ stop_reason: z.string().nullable().optional() }).optional(),
  usage: z.object({ output_tokens: z.number().optional() }).optional(),
});

/** Adapter for Anthropic's Messages API, normalized to/from the OpenAI shape. */
export class AnthropicAdapter extends BaseAdapter {
  readonly id = 'anthropic' as const;
  protected readonly defaultBaseUrl = 'https://api.anthropic.com/v1';

  protected authHeaders(): Record<string, string> {
    return { 'x-api-key': this.apiKey, 'anthropic-version': ANTHROPIC_VERSION };
  }

  async sendChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<ChatCompletionResponse> {
    const response = await this.fetchRaw(
      'POST',
      '/messages',
      toAnthropicRequest(request, false),
      signal,
    );
    const json = await this.parseJson<unknown>(response);
    const parsed = messageResponseSchema.safeParse(json);
    if (!parsed.success) {
      throw new ProviderError('Anthropic returned an unexpected response shape');
    }
    const raw = parsed.data;
    const text = raw.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    const promptTokens = raw.usage.input_tokens;
    const completionTokens = raw.usage.output_tokens;
    return {
      id: raw.id,
      object: 'chat.completion',
      created: nowUnixSeconds(),
      model: raw.model ?? request.model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: text },
          finish_reason: mapAnthropicStopReason(raw.stop_reason),
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
  }

  async *streamChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ChatCompletionChunk> {
    const response = await this.fetchRaw(
      'POST',
      '/messages',
      toAnthropicRequest(request, true),
      signal,
    );
    if (!response.ok) await this.throwHttp(response);
    if (!response.body) throw new ProviderError('Anthropic stream had no response body');

    const id = generateId('chatcmpl');
    const created = nowUnixSeconds();
    let model = request.model;
    let promptTokens = 0;
    let completionTokens = 0;
    let finish: FinishReason = null;
    let roleSent = false;

    const makeChunk = (
      delta: { role?: 'assistant'; content?: string },
      finishReason: FinishReason,
    ): ChatCompletionChunk => ({
      id,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    });

    for await (const event of parseSseEvents(response.body)) {
      if (event.data === '') continue;
      let payload: unknown;
      try {
        payload = JSON.parse(event.data) as unknown;
      } catch {
        continue;
      }

      if (event.event === 'message_start') {
        const parsed = messageStartSchema.safeParse(payload);
        if (parsed.success) {
          model = parsed.data.message?.model ?? model;
          promptTokens = parsed.data.message?.usage?.input_tokens ?? promptTokens;
        }
        yield makeChunk({ role: 'assistant' }, null);
        roleSent = true;
      } else if (event.event === 'content_block_delta') {
        const parsed = contentDeltaSchema.safeParse(payload);
        const text =
          parsed.success && parsed.data.delta?.type === 'text_delta'
            ? parsed.data.delta.text
            : undefined;
        if (typeof text === 'string' && text.length > 0) {
          if (!roleSent) {
            yield makeChunk({ role: 'assistant' }, null);
            roleSent = true;
          }
          yield makeChunk({ content: text }, null);
        }
      } else if (event.event === 'message_delta') {
        const parsed = messageDeltaSchema.safeParse(payload);
        if (parsed.success) {
          finish = mapAnthropicStopReason(parsed.data.delta?.stop_reason) ?? finish;
          completionTokens = parsed.data.usage?.output_tokens ?? completionTokens;
        }
      } else if (event.event === 'message_stop') {
        const finalChunk = makeChunk({}, finish ?? 'stop');
        finalChunk.usage = {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        };
        yield finalChunk;
        return;
      }
    }
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const response = await this.fetchRaw('GET', '/models', undefined, signal);
    const json = await this.parseJson<unknown>(response);
    const parsed = modelsSchema.safeParse(json);
    if (!parsed.success)
      throw new ProviderError('Anthropic returned an unexpected models response');
    return parsed.data.data.map((model) => ({ id: model.id, provider: this.id }));
  }
}
