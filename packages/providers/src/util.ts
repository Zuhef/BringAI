import { randomUUID } from 'node:crypto';
import type { FinishReason } from '@uag/shared';

export function nowUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export function generateId(prefix: string): string {
  return `${prefix}-${randomUUID().replace(/-/g, '')}`;
}

/** Map Anthropic `stop_reason` values to the OpenAI `finish_reason` vocabulary. */
export function mapAnthropicStopReason(reason: string | null | undefined): FinishReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
      return 'stop';
    case 'max_tokens':
      return 'length';
    case 'tool_use':
      return 'tool_calls';
    default:
      return reason ? 'stop' : null;
  }
}

/** Coerce an arbitrary provider finish_reason string into the OpenAI vocabulary. */
export function normalizeFinishReason(value: string | null | undefined): FinishReason {
  switch (value) {
    case 'stop':
    case 'length':
    case 'content_filter':
    case 'tool_calls':
      return value;
    case null:
    case undefined:
      return null;
    default:
      return 'stop';
  }
}
