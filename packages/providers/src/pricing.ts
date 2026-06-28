import type { CostBreakdown, ProviderId, TokenUsage } from '@uag/shared';

/**
 * Model pricing in USD per 1,000,000 tokens.
 *
 * IMPORTANT (per project quality bar): these are DATA, not magic numbers, and
 * not fabricated. They are published list prices captured from each provider's
 * public pricing page on {@link PRICING_LAST_VERIFIED}. Prices change — an
 * operator self-hosting this gateway should re-verify against the sources below
 * and update this table. The cost calculator returns `null` for any model not
 * in this table rather than inventing a number.
 */
export interface ModelPricing {
  /** USD per 1,000,000 input (prompt) tokens. */
  inputPerMillion: number;
  /** USD per 1,000,000 output (completion) tokens. */
  outputPerMillion: number;
}

/** Date the prices below were last verified against the sources. */
export const PRICING_LAST_VERIFIED = '2024-12-01';

/** Where each provider's prices were taken from. */
export const PRICING_SOURCES: Partial<Record<ProviderId, string>> = {
  openai: 'https://openai.com/api/pricing/',
  anthropic: 'https://www.anthropic.com/pricing#anthropic-api',
};

/**
 * Published list prices (USD / 1M tokens). Keyed by the provider's base model
 * id; dated/snapshot ids (e.g. `gpt-4o-2024-08-06`) resolve via {@link findPricing}.
 */
export const PRICING_TABLE: Record<string, ModelPricing> = {
  // --- OpenAI (source: openai.com/api/pricing, verified 2024-12-01) ---
  'gpt-4o': { inputPerMillion: 2.5, outputPerMillion: 10 },
  'gpt-4o-mini': { inputPerMillion: 0.15, outputPerMillion: 0.6 },
  'gpt-4-turbo': { inputPerMillion: 10, outputPerMillion: 30 },
  'gpt-4': { inputPerMillion: 30, outputPerMillion: 60 },
  'gpt-3.5-turbo': { inputPerMillion: 0.5, outputPerMillion: 1.5 },
  o1: { inputPerMillion: 15, outputPerMillion: 60 },
  'o1-mini': { inputPerMillion: 3, outputPerMillion: 12 },

  // --- Anthropic (source: anthropic.com/pricing, verified 2024-12-01) ---
  'claude-3-5-sonnet': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-3-5-haiku': { inputPerMillion: 0.8, outputPerMillion: 4 },
  'claude-3-opus': { inputPerMillion: 15, outputPerMillion: 75 },
  'claude-3-sonnet': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-3-haiku': { inputPerMillion: 0.25, outputPerMillion: 1.25 },
};

/** Round to a sane USD precision (8 dp) to avoid floating-point noise. */
function roundUsd(value: number): number {
  return Math.round(value * 1e8) / 1e8;
}

/**
 * Resolve pricing for a model id. Tries: exact match, then a date/version-suffix
 * strip (e.g. `-2024-08-06`, `-latest`), then the longest matching key prefix.
 * Returns `undefined` if no published price is known.
 */
export function findPricing(model: string): ModelPricing | undefined {
  const exact = PRICING_TABLE[model];
  if (exact) return exact;

  const stripped = model.replace(/[-@](\d{4}-\d{2}-\d{2}|latest|preview|v\d+)$/, '');
  const strippedMatch = PRICING_TABLE[stripped];
  if (strippedMatch) return strippedMatch;

  let best: { key: string; pricing: ModelPricing } | undefined;
  for (const [key, pricing] of Object.entries(PRICING_TABLE)) {
    if (model.startsWith(key) && (best === undefined || key.length > best.key.length)) {
      best = { key, pricing };
    }
  }
  return best?.pricing;
}

/**
 * Compute the cost of a token-usage record for a model. Returns `null` when the
 * model's pricing is not in the table (callers must surface "pricing unknown",
 * never a fake 0).
 */
export function calculateCost(model: string, usage: TokenUsage): CostBreakdown | null {
  const pricing = findPricing(model);
  if (!pricing) return null;

  const promptCost = roundUsd((usage.prompt_tokens / 1_000_000) * pricing.inputPerMillion);
  const completionCost = roundUsd((usage.completion_tokens / 1_000_000) * pricing.outputPerMillion);
  return {
    promptCost,
    completionCost,
    totalCost: roundUsd(promptCost + completionCost),
    currency: 'USD',
  };
}
