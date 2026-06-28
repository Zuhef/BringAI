import { z } from 'zod';
import { ProviderError } from '@uag/shared';
import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatCompletionResponse,
  ModelInfo,
} from '@uag/shared';
import { BaseAdapter } from './base';
import { parseSseEvents } from './sse';
import { nowUnixSeconds, normalizeFinishReason } from './util';

const usageSchema = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  total_tokens: z.number(),
});

const responseSchema = z.object({
  id: z.string(),
  created: z.number().optional(),
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        index: z.number().optional(),
        message: z.object({
          role: z.string().optional(),
          content: z.string().nullable().optional(),
        }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: usageSchema.optional(),
});

const chunkSchema = z.object({
  id: z.string().optional(),
  created: z.number().optional(),
  model: z.string().optional(),
  choices: z.array(
    z.object({
      index: z.number().optional(),
      delta: z.object({ role: z.string().optional(), content: z.string().optional() }).optional(),
      finish_reason: z.string().nullable().optional(),
    }),
  ),
  usage: usageSchema.nullish(),
});

const modelsSchema = z.object({
  data: z.array(z.object({ id: z.string() })),
});

/** Adapter for OpenAI's API. Responses are already OpenAI-shaped; we validate and normalize defensively. */
export class OpenAIAdapter extends BaseAdapter {
  readonly id = 'openai' as const;
  protected readonly defaultBaseUrl = 'https://api.openai.com/v1';

  protected authHeaders(): Record<string, string> {
    return { authorization: `Bearer ${this.apiKey}` };
  }

  async sendChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): Promise<ChatCompletionResponse> {
    const response = await this.fetchRaw(
      'POST',
      '/chat/completions',
      { ...request, stream: false },
      signal,
    );
    const json = await this.parseJson<unknown>(response);
    const parsed = responseSchema.safeParse(json);
    if (!parsed.success) {
      throw new ProviderError('OpenAI returned an unexpected response shape');
    }
    const raw = parsed.data;
    return {
      id: raw.id,
      object: 'chat.completion',
      created: raw.created ?? nowUnixSeconds(),
      model: raw.model ?? request.model,
      choices: raw.choices.map((choice, index) => ({
        index: choice.index ?? index,
        message: { role: 'assistant', content: choice.message.content ?? '' },
        finish_reason: normalizeFinishReason(choice.finish_reason),
      })),
      usage: raw.usage ?? { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
    };
  }

  async *streamChat(
    request: ChatCompletionRequest,
    signal?: AbortSignal,
  ): AsyncIterable<ChatCompletionChunk> {
    const response = await this.fetchRaw(
      'POST',
      '/chat/completions',
      { ...request, stream: true, stream_options: { include_usage: true } },
      signal,
    );
    if (!response.ok) await this.throwHttp(response);
    if (!response.body) throw new ProviderError('OpenAI stream had no response body');

    for await (const event of parseSseEvents(response.body)) {
      if (event.data === '[DONE]') return;
      let payload: unknown;
      try {
        payload = JSON.parse(event.data) as unknown;
      } catch {
        continue; // skip keep-alive/non-JSON lines
      }
      const parsed = chunkSchema.safeParse(payload);
      if (!parsed.success) continue;
      const raw = parsed.data;
      yield {
        id: raw.id ?? 'chatcmpl-stream',
        object: 'chat.completion.chunk',
        created: raw.created ?? nowUnixSeconds(),
        model: raw.model ?? request.model,
        choices: raw.choices.map((choice, index) => ({
          index: choice.index ?? index,
          delta: {
            ...(choice.delta?.role === 'assistant' ? { role: 'assistant' as const } : {}),
            ...(choice.delta?.content !== undefined ? { content: choice.delta.content } : {}),
          },
          finish_reason: normalizeFinishReason(choice.finish_reason),
        })),
        ...(raw.usage ? { usage: raw.usage } : {}),
      };
    }
  }

  async listModels(signal?: AbortSignal): Promise<ModelInfo[]> {
    const response = await this.fetchRaw('GET', '/models', undefined, signal);
    const json = await this.parseJson<unknown>(response);
    const parsed = modelsSchema.safeParse(json);
    if (!parsed.success) throw new ProviderError('OpenAI returned an unexpected models response');
    return parsed.data.data.map((model) => ({ id: model.id, provider: this.id }));
  }
}
