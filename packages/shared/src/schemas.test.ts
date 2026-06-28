import { describe, it, expect } from 'vitest';
import {
  chatCompletionRequestSchema,
  credentialCreateSchema,
  virtualKeyCreateSchema,
  signupSchema,
} from './schemas';

describe('chatCompletionRequestSchema', () => {
  it('accepts a valid request and strips unknown keys', () => {
    const parsed = chatCompletionRequestSchema.parse({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: 'hello' }],
      temperature: 0.7,
      somethingUnknown: 'dropped',
    });
    expect(parsed.model).toBe('gpt-4o-mini');
    expect('somethingUnknown' in parsed).toBe(false);
  });

  it('rejects an empty messages array', () => {
    expect(() => chatCompletionRequestSchema.parse({ model: 'gpt-4o', messages: [] })).toThrow();
  });

  it('rejects out-of-range temperature', () => {
    expect(() =>
      chatCompletionRequestSchema.parse({
        model: 'gpt-4o',
        messages: [{ role: 'user', content: 'hi' }],
        temperature: 5,
      }),
    ).toThrow();
  });
});

describe('credentialCreateSchema', () => {
  it('accepts a valid credential and defaults scope to personal', () => {
    const parsed = credentialCreateSchema.parse({
      provider: 'openai',
      label: 'My OpenAI key',
      apiKey: 'sk-test-placeholder-not-real',
    });
    expect(parsed.scope).toBe('personal');
  });

  it('rejects an unknown provider', () => {
    expect(() =>
      credentialCreateSchema.parse({ provider: 'notreal', label: 'x', apiKey: 'y' }),
    ).toThrow();
  });

  it('rejects unexpected extra keys (strict)', () => {
    expect(() =>
      credentialCreateSchema.parse({
        provider: 'openai',
        label: 'x',
        apiKey: 'y',
        injected: true,
      }),
    ).toThrow();
  });
});

describe('virtualKeyCreateSchema', () => {
  it('accepts a valid spec and coerces expiresAt to a Date', () => {
    const parsed = virtualKeyCreateSchema.parse({
      name: 'prod app',
      credentialIds: ['11111111-1111-1111-1111-111111111111'],
      spendCapUsd: 50,
      expiresAt: '2999-01-01T00:00:00.000Z',
    });
    expect(parsed.expiresAt).toBeInstanceOf(Date);
    expect(parsed.spendCapUsd).toBe(50);
  });

  it('rejects non-uuid credential ids', () => {
    expect(() =>
      virtualKeyCreateSchema.parse({ name: 'x', credentialIds: ['not-a-uuid'] }),
    ).toThrow();
  });

  it('rejects a non-positive spend cap', () => {
    expect(() =>
      virtualKeyCreateSchema.parse({
        name: 'x',
        credentialIds: ['11111111-1111-1111-1111-111111111111'],
        spendCapUsd: -1,
      }),
    ).toThrow();
  });
});

describe('signupSchema', () => {
  it('enforces a minimum password length of 12', () => {
    expect(() => signupSchema.parse({ email: 'a@b.com', password: 'short' })).toThrow();
    const ok = signupSchema.parse({ email: 'a@b.com', password: 'a-long-enough-password' });
    expect(ok.email).toBe('a@b.com');
  });
});
