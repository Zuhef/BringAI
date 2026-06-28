import { describe, it, expect } from 'vitest';
import { AnthropicAdapter, toAnthropicRequest } from './anthropic';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('toAnthropicRequest', () => {
  it('hoists system messages, maps roles, and maps stop/params', () => {
    const body = toAnthropicRequest(
      {
        model: 'claude-3-5-sonnet',
        messages: [
          { role: 'system', content: 'be brief' },
          { role: 'user', content: 'hi' },
          { role: 'assistant', content: 'hello' },
          { role: 'user', content: 'bye' },
        ],
        max_tokens: 100,
        stop: 'STOP',
        temperature: 0.5,
      },
      false,
    );
    expect(body.system).toBe('be brief');
    expect(body.messages).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      { role: 'user', content: 'bye' },
    ]);
    expect(body.max_tokens).toBe(100);
    expect(body.stop_sequences).toEqual(['STOP']);
    expect(body.temperature).toBe(0.5);
  });

  it('defaults max_tokens when omitted (Anthropic requires it)', () => {
    const body = toAnthropicRequest(
      { model: 'claude-3-haiku', messages: [{ role: 'user', content: 'x' }] },
      true,
    );
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.stream).toBe(true);
  });
});

describe('AnthropicAdapter.sendChat', () => {
  it('normalizes content blocks, stop_reason, and usage to OpenAI shape', async () => {
    const fixture = {
      id: 'msg_123',
      type: 'message',
      role: 'assistant',
      model: 'claude-3-5-sonnet-20241022',
      content: [
        { type: 'text', text: 'Hello ' },
        { type: 'text', text: 'world' },
      ],
      stop_reason: 'end_turn',
      usage: { input_tokens: 12, output_tokens: 8 },
    };
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;
    const adapter = new AnthropicAdapter({
      apiKey: 'sk-ant-test',
      fetchImpl: async (url, init) => {
        capturedUrl = String(url);
        capturedInit = init;
        return jsonResponse(fixture);
      },
    });

    const res = await adapter.sendChat({
      model: 'claude-3-5-sonnet',
      messages: [{ role: 'user', content: 'hi' }],
    });

    expect(res.object).toBe('chat.completion');
    expect(res.choices[0]?.message.content).toBe('Hello world');
    expect(res.choices[0]?.finish_reason).toBe('stop');
    expect(res.usage.prompt_tokens).toBe(12);
    expect(res.usage.completion_tokens).toBe(8);
    expect(res.usage.total_tokens).toBe(20);
    expect(capturedUrl).toBe('https://api.anthropic.com/v1/messages');
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers['x-api-key']).toBe('sk-ant-test');
    expect(headers['anthropic-version']).toBeDefined();
  });

  it('maps the max_tokens stop reason to "length"', async () => {
    const fixture = {
      id: 'm',
      content: [{ type: 'text', text: '...' }],
      stop_reason: 'max_tokens',
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    const adapter = new AnthropicAdapter({
      apiKey: 'sk-ant',
      fetchImpl: async () => jsonResponse(fixture),
    });
    const res = await adapter.sendChat({
      model: 'claude-3-haiku',
      messages: [{ role: 'user', content: 'x' }],
    });
    expect(res.choices[0]?.finish_reason).toBe('length');
  });
});

describe('AnthropicAdapter.streamChat', () => {
  it('translates the Anthropic SSE sequence into OpenAI-compatible chunks', async () => {
    const sse = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","model":"claude-3-5-sonnet-20241022","usage":{"input_tokens":9}}}',
      'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hel"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"lo"}}',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
      '',
    ].join('\n\n');
    const adapter = new AnthropicAdapter({
      apiKey: 'sk-ant',
      fetchImpl: async () =>
        new Response(sse, { headers: { 'content-type': 'text/event-stream' } }),
    });

    const chunks = [];
    for await (const chunk of adapter.streamChat({
      model: 'claude-3-5-sonnet',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      chunks.push(chunk);
    }

    const text = chunks.map((chunk) => chunk.choices[0]?.delta.content ?? '').join('');
    expect(text).toBe('Hello');
    expect(chunks[0]?.choices[0]?.delta.role).toBe('assistant');
    const last = chunks[chunks.length - 1];
    expect(last?.choices[0]?.finish_reason).toBe('stop');
    expect(last?.usage?.completion_tokens).toBe(2);
    expect(last?.usage?.prompt_tokens).toBe(9);
  });
});
