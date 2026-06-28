import { NotFoundError, ValidationError } from '@uag/shared';
import type { ProviderId, VirtualKeyRecord } from '@uag/shared';
import type { CredentialRecord, CredentialStore } from './types';

/** Best-effort mapping from a model id to its provider, by well-known prefixes. */
export function inferProvider(model: string): ProviderId | null {
  const m = model.toLowerCase();
  if (m.startsWith('gpt-') || m.startsWith('o1') || m.startsWith('o3') || m.startsWith('chatgpt')) {
    return 'openai';
  }
  if (m.startsWith('claude')) return 'anthropic';
  if (m.startsWith('gemini')) return 'google';
  if (m.startsWith('mistral') || m.startsWith('mixtral') || m.startsWith('codestral')) {
    return 'mistral';
  }
  if (m.startsWith('command')) return 'cohere';
  if (m.startsWith('deepseek')) return 'deepseek';
  if (m.startsWith('grok')) return 'xai';
  return null;
}

async function loadCredentials(
  store: CredentialStore,
  ids: readonly string[],
): Promise<CredentialRecord[]> {
  const loaded = await Promise.all(ids.map((id) => store.findById(id)));
  return loaded.filter((credential): credential is CredentialRecord => credential !== null);
}

/**
 * Choose which of a virtual key's credentials should serve a given model:
 * match by inferred provider; if exactly one credential is attached, use it;
 * otherwise the request is ambiguous and is rejected.
 */
export async function resolveCredentialForModel(
  store: CredentialStore,
  key: VirtualKeyRecord,
  model: string,
): Promise<CredentialRecord> {
  const credentials = await loadCredentials(store, key.credentialIds);
  if (credentials.length === 0) {
    throw new NotFoundError('No usable credentials are attached to this key');
  }

  const wanted = inferProvider(model);
  if (wanted !== null) {
    const match = credentials.find((credential) => credential.provider === wanted);
    if (match) return match;
  }

  const only = credentials[0];
  if (credentials.length === 1 && only) return only;

  throw new ValidationError(`Could not route model "${model}" to a configured provider`);
}
