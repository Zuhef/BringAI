# Architecture

A pnpm monorepo split into framework-agnostic **packages** and runnable **apps**.

## Packages

| Package          | Responsibility                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `@uag/shared`    | OpenAI-compatible types, zod validation schemas, typed errors, log redaction, the SSRF guard, and virtual-key utilities + enforcement rules. |
| `@uag/crypto`    | AES-256-GCM envelope key vault and master-key loading/entropy validation.                       |
| `@uag/providers` | The `ProviderAdapter` interface, a `BaseAdapter` (SSRF + timeout + error normalization), OpenAI and Anthropic adapters, an SSE parser, and the pricing/cost table. |
| `@uag/db`        | Prisma schema, generated client, and the initial migration.                                     |

## Apps

| App            | Responsibility                                                                                |
| -------------- | --------------------------------------------------------------------------------------------- |
| `apps/gateway` | Fastify service exposing the OpenAI-compatible `/v1/*` proxy. Pure pipeline, dependency-injected stores so it runs with in-memory or Postgres persistence. |
| `apps/worker`  | Cron-style process: expire keys, roll up usage, evaluate budget alerts.                       |
| `apps/web`     | _Roadmap_ — the BYOK chat workspace UI.                                                        |

## Request lifecycle (proxy)

1. **Authenticate** — extract the `Bearer` virtual key, hash it (SHA-256), look it
   up, and check it is active and unexpired.
2. **Rate limit** — token buckets per virtual key and per client IP; over-limit
   returns `429` with `Retry-After`.
3. **Validate** — the request body is parsed with a zod schema.
4. **Enforce (pre-flight)** — model allow-list and spend cap are checked *before*
   any upstream call. A reached cap returns `402` and the provider is never hit.
5. **Resolve & decrypt** — the model is mapped to one of the key's provider
   credentials; the credential is decrypted by the key vault and the decrypt is
   written to the audit log.
6. **Call & normalize** — the matching adapter calls the provider and translates
   the response (including SSE streams) back to the OpenAI shape.
7. **Meter** — tokens, cost, latency, and status are written to the usage ledger;
   spend is added to the virtual key.

## Storage strategy

The gateway depends on small interfaces (`VirtualKeyStore`, `CredentialStore`,
`UsageRecorder`, `AuditLogger`), not on a database directly. Two implementations
ship today:

- **In-memory** — zero dependencies; ideal for tests and ephemeral/air-gapped use.
- **Postgres** (`@uag/db`) — durable; selected automatically when `DATABASE_URL`
  is set.

This is what makes the whole pipeline unit-testable in-process with a mock
adapter and a real key vault, and it keeps the app code identical across
deployments.

## Security model

See the [Security](../README.md#security) section of the README and
[SECURITY.md](../SECURITY.md). In short: envelope encryption with per-record data
keys, plaintext keys never persisted, fail-closed startup, SSRF validation of
user-configured URLs, secret redaction in logs, strict response headers, and an
immutable audit log.

## Extension points

- **New provider** — implement `ProviderAdapter` (usually by extending
  `BaseAdapter`) and register it in the factory. See the walkthrough in
  [CONTRIBUTING.md](../CONTRIBUTING.md).
- **New store backend** — implement the store interfaces in `apps/gateway/src/types.ts`.
- **New notifier** — implement `Notifier` in the worker's budget-alert job.
