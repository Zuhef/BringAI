/**
 * Canonical list of provider identifiers supported by the gateway.
 * Adding a provider starts here, then a matching adapter in `@uag/providers`.
 */
export const PROVIDER_IDS = [
  'openai',
  'anthropic',
  'google',
  'mistral',
  'groq',
  'cohere',
  'openrouter',
  'azure-openai',
  'bedrock',
  'xai',
  'deepseek',
  'together',
  'perplexity',
  'ollama',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google Gemini',
  mistral: 'Mistral',
  groq: 'Groq',
  cohere: 'Cohere',
  openrouter: 'OpenRouter',
  'azure-openai': 'Azure OpenAI',
  bedrock: 'AWS Bedrock',
  xai: 'xAI (Grok)',
  deepseek: 'DeepSeek',
  together: 'Together AI',
  perplexity: 'Perplexity',
  ollama: 'Ollama (self-hosted)',
};

/** Providers that accept a user-configured base URL and therefore require SSRF validation. */
export const PROVIDERS_WITH_CUSTOM_BASE_URL: ReadonlySet<ProviderId> = new Set<ProviderId>([
  'ollama',
  'azure-openai',
  'openrouter',
]);

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value);
}

/** Prefix for live virtual keys minted by the gateway. */
export const VIRTUAL_KEY_LIVE_PREFIX = 'uag_live_';
/** Prefix for test-mode virtual keys. */
export const VIRTUAL_KEY_TEST_PREFIX = 'uag_test_';
