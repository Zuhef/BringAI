import { describe, it, expect } from 'vitest';
import { createAdapter, isImplementedProvider, IMPLEMENTED_PROVIDERS } from './factory';
import { OpenAIAdapter } from './openai';
import { AnthropicAdapter } from './anthropic';

describe('createAdapter', () => {
  it('creates the OpenAI adapter', () => {
    expect(createAdapter('openai', { apiKey: 'sk-x' })).toBeInstanceOf(OpenAIAdapter);
  });

  it('creates the Anthropic adapter', () => {
    expect(createAdapter('anthropic', { apiKey: 'sk-ant-x' })).toBeInstanceOf(AnthropicAdapter);
  });

  it('throws a clear error for providers not wired on this instance', () => {
    expect(() => createAdapter('mistral', { apiKey: 'x' })).toThrow(/not supported/i);
  });
});

describe('registry helpers', () => {
  it('reports which providers are implemented', () => {
    expect(IMPLEMENTED_PROVIDERS).toContain('openai');
    expect(IMPLEMENTED_PROVIDERS).toContain('anthropic');
    expect(isImplementedProvider('anthropic')).toBe(true);
    expect(isImplementedProvider('google')).toBe(false);
  });
});
