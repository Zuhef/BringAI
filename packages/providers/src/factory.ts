import { ValidationError } from '@uag/shared';
import type { ProviderId } from '@uag/shared';
import type { AdapterConfig, ProviderAdapter } from './types';
import { OpenAIAdapter } from './openai';
import { AnthropicAdapter } from './anthropic';

type AdapterConstructor = new (config: AdapterConfig) => ProviderAdapter;

/**
 * Providers with a working adapter in this build. The remaining ids in
 * `PROVIDER_IDS` (Google, Mistral, Groq, etc.) are intentionally not wired yet —
 * adding one means implementing the `ProviderAdapter` interface and registering
 * it here (see CONTRIBUTING "Adding a new provider adapter").
 */
const REGISTRY: Partial<Record<ProviderId, AdapterConstructor>> = {
  openai: OpenAIAdapter,
  anthropic: AnthropicAdapter,
};

export const IMPLEMENTED_PROVIDERS = Object.keys(REGISTRY) as ProviderId[];

export function isImplementedProvider(id: ProviderId): boolean {
  return id in REGISTRY;
}

/** Construct an adapter for a provider, or throw if it is not supported on this instance. */
export function createAdapter(provider: ProviderId, config: AdapterConfig): ProviderAdapter {
  const Ctor = REGISTRY[provider];
  if (Ctor === undefined) {
    throw new ValidationError(`Provider "${provider}" is not supported on this instance`);
  }
  return new Ctor(config);
}
