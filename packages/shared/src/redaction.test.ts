import { describe, it, expect } from 'vitest';
import { maskSecret, redact, redactString, redactHeaders, REDACTED } from './redaction';

describe('maskSecret', () => {
  it('shows a short prefix and suffix for long secrets', () => {
    expect(maskSecret('sk-proj-ABCDEFGHIJKLMNOP')).toBe('sk-...MNOP');
  });

  it('fully masks secrets too short to safely reveal', () => {
    expect(maskSecret('abcdefg')).toBe('****');
    expect(maskSecret('1234567')).toBe('****');
  });

  it('returns empty string for empty input', () => {
    expect(maskSecret('')).toBe('');
  });
});

describe('redactString', () => {
  it.each([
    ['OpenAI', 'token sk-ABCDEFGHIJKLMNOPQRSTUV done'],
    ['Anthropic', 'key sk-ant-ABCDEFGHIJKLMNOP here'],
    ['virtual key', 'use uag_live_ABCDEFGHIJKLMNOP now'],
    ['AWS', 'id AKIAIOSFODNN7EXAMPLE end'],
    ['GitHub', 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345 token'],
    ['Google', 'AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ01234 key'],
    ['Groq', 'gsk_ABCDEFGHIJKLMNOPQRSTUVWX token'],
  ])('redacts a %s-style secret', (_label, input) => {
    const out = redactString(input);
    expect(out).toContain(REDACTED);
    expect(out).not.toMatch(/ABCDEFGHIJKLMNOP|AKIAIOSFODNN7EXAMPLE/);
  });

  it('redacts bearer tokens', () => {
    const out = redactString('Authorization: Bearer abc123DEF456ghi789');
    expect(out).toContain(REDACTED);
    expect(out).not.toContain('abc123DEF456ghi789');
  });

  it('leaves non-secret text untouched', () => {
    expect(redactString('the quick brown fox')).toBe('the quick brown fox');
  });
});

describe('redact', () => {
  it('redacts values under sensitive keys regardless of content', () => {
    const out = redact({ authorization: 'Bearer foo', password: 'hunter2', okay: 'visible' });
    expect(out.authorization).toBe(REDACTED);
    expect(out.password).toBe(REDACTED);
    expect(out.okay).toBe('visible');
  });

  it('scrubs secret-looking string values under non-sensitive keys', () => {
    const out = redact({ note: 'my key sk-ABCDEFGHIJKLMNOPQRSTUV ok' });
    expect(out.note).not.toContain('sk-ABCDEFGHIJKLMNOPQRSTUV');
    expect(out.note).toContain(REDACTED);
  });

  it('handles nested objects and arrays', () => {
    const out = redact({
      level1: { apiKey: 'sk-ABCDEFGHIJKLMNOPQRSTUV', items: ['plain', 'uag_live_ABCDEFGHIJKL'] },
    });
    expect(out.level1.apiKey).toBe(REDACTED);
    expect(out.level1.items[0]).toBe('plain');
    expect(out.level1.items[1]).toBe(REDACTED);
  });

  it('does not mutate the input object', () => {
    const input = { authorization: 'Bearer secret-token-value' };
    redact(input);
    expect(input.authorization).toBe('Bearer secret-token-value');
  });

  it('handles circular references without throwing', () => {
    const a: Record<string, unknown> = { name: 'x' };
    a.self = a;
    const out = redact(a) as Record<string, unknown>;
    expect(out.self).toBe('[Circular]');
  });

  it('redacts Error messages', () => {
    const out = redact({ err: new Error('failed with sk-ABCDEFGHIJKLMNOPQRSTUV') }) as {
      err: { name: string; message: string };
    };
    expect(out.err.message).toContain(REDACTED);
    expect(out.err.message).not.toContain('sk-ABCDEFGHIJKLMNOPQRSTUV');
  });

  it('converts Maps and redacts by key and value', () => {
    const out = redact({
      m: new Map<string, string>([
        ['password', 'secret'],
        ['note', 'sk-ABCDEFGHIJKLMNOPQRSTUV'],
      ]),
    }) as unknown as { m: Record<string, string> };
    expect(out.m.password).toBe(REDACTED);
    expect(out.m.note).toBe(REDACTED);
  });
});

describe('redactHeaders', () => {
  it('redacts authorization and cookie headers', () => {
    const out = redactHeaders({
      authorization: 'Bearer sk-ABCDEFGHIJKLMNOPQRSTUV',
      cookie: 'session=abc',
      'content-type': 'application/json',
    });
    expect(out.authorization).toBe(REDACTED);
    expect(out.cookie).toBe(REDACTED);
    expect(out['content-type']).toBe('application/json');
  });
});
