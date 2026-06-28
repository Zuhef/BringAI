import { describe, it, expect } from 'vitest';
import { parseSseEvents, type SseEvent } from './sse';

function streamOf(text: string): ReadableStream<Uint8Array> {
  return new Response(text).body as ReadableStream<Uint8Array>;
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<SseEvent[]> {
  const out: SseEvent[] = [];
  for await (const event of parseSseEvents(stream)) out.push(event);
  return out;
}

describe('parseSseEvents', () => {
  it('parses data-only events (OpenAI style)', async () => {
    const events = await collect(streamOf('data: {"a":1}\n\ndata: [DONE]\n\n'));
    expect(events).toEqual([
      { event: undefined, data: '{"a":1}' },
      { event: undefined, data: '[DONE]' },
    ]);
  });

  it('parses event + data blocks (Anthropic style)', async () => {
    const events = await collect(
      streamOf('event: message_start\ndata: {"x":1}\n\nevent: ping\ndata: {}\n\n'),
    );
    expect(events[0]).toEqual({ event: 'message_start', data: '{"x":1}' });
    expect(events[1]?.event).toBe('ping');
  });

  it('handles CRLF newlines and multi-line data', async () => {
    const events = await collect(streamOf('data: line1\r\ndata: line2\r\n\r\n'));
    expect(events[0]?.data).toBe('line1\nline2');
  });

  it('reassembles an event split across stream chunks', async () => {
    const encoder = new TextEncoder();
    const parts = ['data: {"hel', 'lo":true}\n\n'];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(encoder.encode(part));
        controller.close();
      },
    });
    const events = await collect(stream);
    expect(events[0]?.data).toBe('{"hello":true}');
  });

  it('ignores comment lines', async () => {
    const events = await collect(streamOf(': keep-alive\n\ndata: real\n\n'));
    expect(events).toEqual([{ event: undefined, data: 'real' }]);
  });
});
