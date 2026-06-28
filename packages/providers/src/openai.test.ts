import { describe, it, expect } from 'vitest';
import { OpenAIAdapter } from './openai';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('OpenAIAdapter.sendChat', () => {
  it('normalizes a chat completion and sends the right request', async () => {
    const fixture = {
      id: 'chatcmpl-abc',
      object: 'chat.completion',
      created: 1_700_000_000,
      model: 'gpt-4o-mini',
      choices: [
        { index: 0, message: { role: 'assistant', content: 'Hello!' }, finish_reason: 'stop' },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const adapter = new OpenAIAdapter({
      apiKey: 'sk-test-not-real',
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedInit = init;
        return jsonResponse(fixture);
      },
    });

    const res = await adapter.sendChat({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.choices[0]?.message.content).toBe('Hello!');
    expect(res.choices[0]?.finish_reason).toBe('stop');
    expect(res.usage.total_tokens).toBe(15);
    expect(capturedUrl).toBe('https://api.openai.com/v1/chat/completions');
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer sk-test-not-real');
    expect(JSON.parse(String(capturedInit?.body)).stream).toBe(false);
  });

  it('throws a PROVIDER_AUTH error on 401', async () => {
    const adapter = new OpenAIAdapter({
      apiKey: 'sk-test',
      fetchImpl: async () => jsonResponse({ error: 'unauthorized' }, 401),
    });
    await expect(
      adapter.sendChat({ model: 'gpt-4o', messages: [{ role: 'user', content: 'x' }] }),
    ).rejects.toMatchObject({ code: 'PROVIDER_AUTH' });
  });
});

describe('OpenAIAdapter.streamChat', () => {
  it('yields content chunks and stops at [DONE]', async () => {
    const sse = [
      'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}',
      'data: {"id":"1","choices":[{"index":0,"delta":{"content":"Hel"},"finish_reason":null}]}',
      'data: {"id":"1","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":null}]}',
      'data: {"id":"1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}',
      'data: [DONE]',
      '',
    ].join('\n\n');
    const adapter = new OpenAIAdapter({
      apiKey: 'sk-test',
      fetchImpl: async () =>
        new Response(sse, { headers: { 'content-type': 'text/event-stream' } }),
    });

    const chunks = [];
    for await (const chunk of adapter.streamChat({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      chunks.push(chunk);
    }

    const text = chunks.map((chunk) => chunk.choices[0]?.delta.content ?? '').join('');
    expect(text).toBe('Hello');
    const last = chunks[chunks.length - 1];
    expect(last?.choices[0]?.finish_reason).toBe('stop');
    expect(last?.usage?.total_tokens).toBe(5);
  });
});

describe('OpenAIAdapter.listModels', () => {
  it('maps the model ids', async () => {
    const adapter = new OpenAIAdapter({
      apiKey: 'sk-test',
      fetchImpl: async () =>
        jsonResponse({ object: 'list', data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] }),
    });
    const models = await adapter.listModels();
    expect(models.map((model) => model.id)).toEqual(['gpt-4o', 'gpt-4o-mini']);
    expect(models[0]?.provider).toBe('openai');
  });
});

describe('OpenAIAdapter.estimateCost', () => {
  it('computes cost from the pricing table', () => {
    const adapter = new OpenAIAdapter({ apiKey: 'sk-test' });
    const cost = adapter.estimateCost('gpt-4o-mini', {
      prompt_tokens: 1_000_000,
      completion_tokens: 1_000_000,
      total_tokens: 2_000_000,
    });
    expect(cost?.promptCost).toBeCloseTo(0.15, 6);
    expect(cost?.completionCost).toBeCloseTo(0.6, 6);
    expect(cost?.totalCost).toBeCloseTo(0.75, 6);
  });

  it('returns null for an unknown model', () => {
    const adapter = new OpenAIAdapter({ apiKey: 'sk-test' });
    expect(
      adapter.estimateCost('unknown', { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }),
    ).toBeNull();
  });
});
