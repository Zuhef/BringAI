/**
 * Minimal Server-Sent Events parser. Consumes a byte stream and yields one
 * {@link SseEvent} per `\n\n`-delimited block, collecting `event:` and `data:`
 * fields per the SSE spec. Used to normalize streaming responses from providers
 * (OpenAI sends `data:` only; Anthropic sends `event:` + `data:`).
 */
export interface SseEvent {
  event: string | undefined;
  data: string;
}

function parseBlock(block: string): SseEvent | undefined {
  let event: string | undefined;
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice('event:'.length).trim();
    } else if (line.startsWith('data:')) {
      let value = line.slice('data:'.length);
      if (value.startsWith(' ')) value = value.slice(1);
      dataLines.push(value);
    }
  }
  if (dataLines.length === 0 && event === undefined) return undefined;
  return { event, data: dataLines.join('\n') };
}

export async function* parseSseEvents(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<SseEvent> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let idx = buffer.indexOf('\n\n');
      while (idx !== -1) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const ev = parseBlock(block);
        if (ev) yield ev;
        idx = buffer.indexOf('\n\n');
      }
    }
    const tail = (buffer + decoder.decode()).replace(/\r\n/g, '\n');
    const ev = parseBlock(tail);
    if (ev) yield ev;
  } finally {
    reader.releaseLock();
  }
}
