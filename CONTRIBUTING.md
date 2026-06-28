# Contributing

Thanks for your interest in improving the Universal AI Gateway!

## Local development

Prerequisites: **Node ≥ 20** and **pnpm** via Corepack.

```bash
corepack enable
pnpm install            # also generates the Prisma client (db postinstall)
```

Common commands (run from the repo root):

| Command              | What it does                                  |
| -------------------- | --------------------------------------------- |
| `pnpm typecheck`     | `tsc --noEmit` across every package/app       |
| `pnpm lint`          | ESLint                                         |
| `pnpm format`        | Prettier write · `pnpm format:check` to verify |
| `pnpm test`          | Vitest (unit + integration)                   |
| `pnpm audit`         | Dependency vulnerability scan                 |

Run the gateway locally (in-memory, no database):

```bash
export MASTER_ENCRYPTION_KEY="$(openssl rand -base64 32)"
pnpm --filter @uag/gateway start
```

## Branches & commits

- Branch names: `feat/<short-desc>`, `fix/<short-desc>`, `docs/<short-desc>`.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/):
  `feat(providers): add Mistral adapter`, `fix(gateway): correct retry-after`.

## Pull request checklist

Before opening a PR, ensure `pnpm typecheck`, `pnpm lint`, `pnpm format:check`,
and `pnpm test` all pass, add tests for new logic, never commit secrets, and
update `CHANGELOG.md` / docs when behavior changes. The PR template encodes this.

## Adding a new provider adapter

Adapters are the main extension point. Each one normalizes a provider's native
API to the OpenAI-compatible shapes in `@uag/shared`. Here's the full path using
an example provider `acme`:

1. **Register the id** in `packages/shared/src/constants.ts`: add `'acme'` to
   `PROVIDER_IDS` and a label in `PROVIDER_LABELS`. If it accepts a user-supplied
   base URL, also add it to `PROVIDERS_WITH_CUSTOM_BASE_URL`.

2. **Create the adapter** at `packages/providers/src/acme.ts`, extending
   `BaseAdapter`:

   ```ts
   import { BaseAdapter } from './base';
   export class AcmeAdapter extends BaseAdapter {
     readonly id = 'acme' as const;
     protected readonly defaultBaseUrl = 'https://api.acme.ai/v1';
     protected authHeaders() {
       return { authorization: `Bearer ${this.apiKey}` };
     }
     async sendChat(request, signal) {
       /* translate -> POST -> normalize to ChatCompletionResponse */
     }
     async *streamChat(request, signal) {
       /* parse SSE via parseSseEvents -> yield ChatCompletionChunk */
     }
     async listModels(signal) {
       /* GET models -> ModelInfo[] */
     }
   }
   ```

   `BaseAdapter` already gives you SSRF-validated base-URL resolution, a request
   timeout, normalized error handling, and `estimateCost` (from the pricing
   table). Reuse `parseSseEvents` (`./sse`) for streaming and the helpers in
   `./util` for finish-reason mapping.

3. **Add pricing** in `packages/providers/src/pricing.ts`: real published list
   prices (USD per 1M tokens) with the source URL in `PRICING_SOURCES` and the
   capture date in `PRICING_LAST_VERIFIED`. Do not invent numbers — unknown
   models must return `null` cost.

4. **Register** the adapter in `packages/providers/src/factory.ts` `REGISTRY`.

5. **Test with fixtures** in `packages/providers/src/acme.test.ts` — inject a
   fake `fetchImpl` returning recorded responses; never make live network calls
   in tests (CI must be deterministic). Cover `sendChat`, `streamChat`,
   `listModels`, and error mapping.

6. **Verify**: `pnpm typecheck && pnpm test && pnpm lint`.

That's it — the gateway picks up the new provider through the factory and routes
models to it by prefix inference (extend `inferProvider` in
`apps/gateway/src/resolve.ts` if the model ids need explicit mapping).
