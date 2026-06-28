<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg" />
    <img src="docs/assets/logo.svg" alt="Universal AI Gateway" width="96" height="96" />
  </picture>
</p>

<h1 align="center">Universal AI Gateway</h1>

<p align="center">
  One self-hosted, open-source control plane for every AI provider — bring your own keys.
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg" />
  <img alt="Node >= 20" src="https://img.shields.io/badge/node-%3E%3D20-339933.svg" />
  <img alt="Tests: 176 passing" src="https://img.shields.io/badge/tests-176%20passing-brightgreen.svg" />
  <img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-orange.svg" />
</p>

---

**Universal AI Gateway** is meant to be _two things in one product_:

1. A **BYOK chat workspace** — add your own API keys for OpenAI, Anthropic, and
   more, then chat and compare models in one place.
2. A **unified, OpenAI-compatible proxy** — point any OpenAI SDK at your instance
   with a gateway-issued **virtual key** and route to whichever real provider you
   want, using your stored credentials. One integration, swap providers without
   rewriting code.

Both halves share one **security-grade key vault** and one **usage ledger**.

> **Honest status (alpha).** This release ships the proxy, the key vault, the
> provider-normalization layer, the data model, and the background worker —
> all type-checked and unit/integration-tested. The **chat workspace UI is on the
> roadmap** and is not in this build. Where something isn't done, it's listed
> under [Roadmap](#roadmap), not described as if it exists.

## Why not just use LiteLLM or LibreChat?

The wedge is a **security-engineered key vault as a first-class feature**:
AES-256-GCM envelope encryption at rest, masked display everywhere, scoped and
expiring **virtual keys** (so you hand a downstream app a gateway key, never a
real provider key), spend caps enforced before the upstream call, and an
immutable audit log of every credential decrypt — all open-source and
air-gappable.

## Features

### Available now (implemented & tested)

- ✅ **OpenAI-compatible proxy** — `POST /v1/chat/completions` (JSON + SSE
  streaming) and `GET /v1/models`, authenticated with a virtual key.
- ✅ **Security-grade key vault** — AES-256-GCM envelope encryption, per-record
  data keys, AAD binding, tamper detection; the process refuses to start without
  a strong `MASTER_ENCRYPTION_KEY`.
- ✅ **Virtual keys** — minted as `uag_live_…`, stored only as a SHA-256 hash,
  with optional spend caps, expiry, and model allow-lists enforced **before** the
  upstream request.
- ✅ **Provider adapters** — OpenAI and Anthropic, normalized to a common
  interface, with streaming translation and cost estimation from a sourced,
  dated pricing table.
- ✅ **Usage metering & immutable audit log** — every request records tokens,
  cost, latency, and status; every credential decrypt is audited.
- ✅ **Abuse protection** — per-virtual-key and per-IP token-bucket rate limiting
  (429 + `Retry-After`), SSRF protection on user-configured base URLs, log
  redaction of secrets, and strict security headers.
- ✅ **Background worker** — expires keys, rolls up usage, and evaluates budget
  alerts.

### Roadmap

- ⏳ Chat workspace web UI (`apps/web`) with streaming, comparison mode, history.
- ⏳ Session auth (email/password + GitHub/Google OAuth).
- ⏳ The remaining provider adapters (Google, Mistral, Groq, Cohere, OpenRouter,
  Azure OpenAI, Bedrock, xAI, DeepSeek, Together, Perplexity, Ollama).
- ⏳ Usage/cost analytics dashboards, teams/RBAC UI, invites.
- ⏳ Redis-backed distributed rate limiting, circuit breaker + failover, email
  budget notifications, semantic caching.


## Architecture

```mermaid
flowchart LR
  subgraph Client
    SDK[Developer's OpenAI SDK]
    Browser[Browser - roadmap]
  end

  SDK -->|virtual key| GW[apps/gateway<br/>Fastify proxy]
  Browser -.roadmap.-> Web[apps/web<br/>Next.js UI]

  subgraph Packages
    Crypto[@uag/crypto<br/>key vault]
    Shared[@uag/shared<br/>SSRF · redaction · rules]
    Providers[@uag/providers<br/>adapters + pricing]
    DB[@uag/db<br/>Prisma schema]
  end

  GW --> Crypto
  GW --> Shared
  GW --> Providers
  GW --> DB
  Web -.roadmap.-> DB

  Providers --> OpenAI[(OpenAI)]
  Providers --> Anthropic[(Anthropic)]
  Providers -.roadmap.-> Others[(...12 more)]

  GW --> PG[(Postgres)]
  Worker[apps/worker<br/>cron jobs] --> PG
  GW -.optional.-> Redis[(Redis)]
```

Storage is pluggable: the gateway ships **in-memory** stores (ephemeral /
air-gapped) and **Postgres-backed** stores (via `@uag/db`), selected by whether
`DATABASE_URL` is set.

## Request flow (proxy call)

```mermaid
sequenceDiagram
  participant Dev as Developer App
  participant GW as Gateway
  participant Vault as Key Vault
  participant Prov as Provider

  Dev->>GW: POST /v1/chat/completions (Bearer uag_live_…)
  GW->>GW: hash key, look up, check active/expiry
  GW->>GW: rate limit (per key + per IP)
  GW->>GW: enforce model allow-list + spend cap (before upstream)
  GW->>Vault: decrypt provider credential (audited)
  Vault-->>GW: provider API key
  GW->>Prov: native API call (translated)
  Prov-->>GW: native response (streamed)
  GW-->>Dev: OpenAI-compatible response (streamed)
  GW->>GW: record usage + spend + audit log
```


## Data model

```mermaid
erDiagram
  User ||--o{ Session : has
  User ||--o{ Membership : "member of"
  Org ||--o{ Membership : has
  User ||--o{ OAuthAccount : links
  User ||--o{ ProviderCredential : owns
  Org ||--o{ ProviderCredential : owns
  VirtualKey ||--o{ VirtualKeyCredential : uses
  ProviderCredential ||--o{ VirtualKeyCredential : "linked by"
  User ||--o{ VirtualKey : owns
  VirtualKey ||--o{ UsageRecord : meters
  VirtualKey ||--o{ AuditLog : audited
  ProviderCredential ||--o{ AuditLog : audited
  User ||--o{ Project : owns
  Project ||--o{ Conversation : contains
  Conversation ||--o{ Message : contains
  Org ||--o{ Invite : sends
  User ||--o{ BudgetAlert : sets

  ProviderCredential {
    string id PK
    string provider
    json encrypted "AES-256-GCM envelope"
    string maskedKey
    enum status
  }
  VirtualKey {
    string id PK
    string hash UK "SHA-256, plaintext never stored"
    decimal spendCapUsd
    decimal spentUsd
    datetime expiresAt
    string[] allowedModels
  }
  UsageRecord {
    string id PK
    string provider
    string model
    int totalTokens
    decimal costUsd "null if pricing unknown"
    int latencyMs
    int statusCode
  }
  AuditLog {
    string id PK
    string action
    boolean success
    datetime createdAt "insert-only / immutable"
  }
```


## Quick start

Prerequisites: **Node ≥ 20** and **pnpm** (via Corepack). Docker is optional.

### Option A — run the gateway locally (in-memory, no database)

This is the fastest way to try the proxy; data is not persisted.

```bash
corepack enable
pnpm install

# generate a strong 256-bit master key
export MASTER_ENCRYPTION_KEY="$(openssl rand -base64 32)"   # PowerShell: $env:MASTER_ENCRYPTION_KEY = [Convert]::ToBase64String((1..32 | % {Get-Random -Max 256}))

pnpm --filter @uag/gateway start
# in another shell:
curl http://localhost:8080/healthz       # -> {"status":"ok"}
```

### Option B — full stack with Docker (Postgres + Redis + gateway + worker)

```bash
cp .env.example .env          # then set MASTER_ENCRYPTION_KEY in .env
docker compose up --build
```

The gateway applies the database migration on startup, then serves on `:8080`.

> ℹ️ The container build was authored against the standard Node/pnpm/Prisma flow
> but was **not executed** in the environment this repo was assembled in (no
> Docker available). Validate `docker compose build` once in your environment.

## Configuration

Provider API keys are **not** set here — they go in the encrypted key vault. This
table covers infrastructure/platform variables.

| Variable                    | Required | Default     | Used by        | Description                                                        |
| --------------------------- | -------- | ----------- | -------------- | ------------------------------------------------------------------ |
| `MASTER_ENCRYPTION_KEY`     | **yes**  | —           | gateway,worker | 256-bit base64 key for envelope encryption. App refuses weak keys. |
| `DATABASE_URL`              | no\*     | —           | gateway,worker | Postgres URL. If unset, the gateway uses in-memory stores.         |
| `REDIS_URL`                 | no       | —           | gateway        | Reserved for distributed rate limiting (roadmap).                  |
| `GATEWAY_PORT`              | no       | `8080`      | gateway        | Port the proxy listens on.                                         |
| `GATEWAY_HOST`              | no       | `0.0.0.0`   | gateway        | Bind address.                                                      |
| `RATE_LIMIT_PER_KEY`        | no       | `60`        | gateway        | Requests per window, per virtual key.                              |
| `RATE_LIMIT_PER_IP`         | no       | `120`       | gateway        | Requests per window, per IP.                                       |
| `RATE_LIMIT_WINDOW_SECONDS` | no       | `60`        | gateway        | Rate-limit window length.                                          |
| `LOG_LEVEL`                 | no       | `info`      | gateway        | pino log level.                                                    |
| `APP_URL`, `SESSION_SECRET` | no       | —           | web (roadmap)  | Web app base URL and cookie-signing secret.                        |
| `GITHUB_*`, `GOOGLE_*`      | no       | —           | web (roadmap)  | OAuth credentials.                                                 |
| `SMTP_*`                    | no       | —           | worker (roadmap) | Email transport for budget alerts/invites.                       |

\* Required for persistence; optional for the ephemeral in-memory mode.


## Using the proxy

A **virtual key** is the credential you give to downstream apps. It is minted by
the gateway (`mintVirtualKey` in `@uag/shared`, or via the web UI on the roadmap),
scoped to one or more stored provider credentials, and resolved to the real key
at request time. The wire format is OpenAI-compatible, so any OpenAI client works
with a one-line base-URL change.

### curl

```bash
curl http://localhost:8080/v1/chat/completions \
  -H "Authorization: Bearer uag_live_your_virtual_key" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4o-mini",
    "messages": [{ "role": "user", "content": "Hello!" }]
  }'
```

Add `"stream": true` to receive Server-Sent Events terminated by `data: [DONE]`.

### OpenAI Python SDK

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://localhost:8080/v1",   # the only change
    api_key="uag_live_your_virtual_key",
)
resp = client.chat.completions.create(
    model="claude-3-5-sonnet",             # routed to Anthropic via your stored key
    messages=[{"role": "user", "content": "Hello!"}],
)
print(resp.choices[0].message.content)
```

### OpenAI Node SDK

```ts
import OpenAI from 'openai';

const client = new OpenAI({
  baseURL: 'http://localhost:8080/v1', // the only change
  apiKey: 'uag_live_your_virtual_key',
});
const resp = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Hello!' }],
});
```

The gateway infers the provider from the model id, decrypts the matching stored
credential, enforces the key's spend cap / expiry / model allow-list **before**
calling upstream, then meters usage and cost.


## Project structure

```
apps/
  gateway/   # Fastify OpenAI-compatible proxy (implemented)
  worker/    # cron-style jobs: key expiry, usage rollup, budget alerts (implemented)
packages/
  shared/    # types, zod schemas, SSRF guard, log redaction, virtual-key rules
  crypto/    # AES-256-GCM envelope key vault + master-key validation
  providers/ # ProviderAdapter interface + OpenAI/Anthropic adapters + pricing
  db/        # Prisma schema, generated client, initial migration
docs/        # logo + architecture/api-reference docs
```

## Security

- **Encryption at rest:** AES-256-GCM envelope encryption; a unique data key per
  record, wrapped by the master key; auth tag verified on every decrypt.
- **No plaintext keys:** provider keys live only as ciphertext; virtual keys are
  stored only as SHA-256 hashes and verified in constant time.
- **Fail-closed startup:** the process refuses to boot without a strong
  `MASTER_ENCRYPTION_KEY` (length + entropy checked).
- **Abuse & SSRF:** per-key/per-IP token-bucket rate limiting; user-configured
  base URLs are validated against private/reserved IP ranges (with DNS
  resolution) before any request.
- **No secret leakage:** a redaction utility scrubs keys from logs; secure
  response headers on every response; all API input validated with zod.
- **Auditability:** every credential decrypt and key use is written to an
  insert-only audit log.

See [SECURITY.md](SECURITY.md) for the disclosure policy and operator duties.

## What's verified

Run locally with `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm format:check`,
`pnpm audit`:

- ✅ Typecheck (6 packages/apps), ESLint, Prettier — clean.
- ✅ **176 unit/integration tests** pass (encryption round-trips & tamper
  detection, SSRF ranges, redaction, cost math, provider normalization, the full
  gateway pipeline via in-process HTTP, rate limiting, worker job logic).
- ✅ `pnpm audit` — no known vulnerabilities.
- ✅ Gateway boots and serves `/healthz` over HTTP (verified in-memory mode).
- ⏳ Not yet validated end-to-end here: `docker compose build`, and live calls
  against real provider APIs (require Docker / real keys).

## Roadmap

See the [Roadmap](#roadmap) items above. Short version: chat web UI, the
remaining provider adapters, analytics dashboards, teams/RBAC, Redis-backed rate
limiting, failover/circuit-breaker, and an email/webhook budget notifier.

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md), including a
step-by-step **"Adding a new provider adapter"** walkthrough. By participating
you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). If you'd rather prevent a competitor from offering this as a
closed paid SaaS without contributing back, **AGPL-3.0** is a reasonable
alternative — this project chose MIT deliberately to maximize adoption.
