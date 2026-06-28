# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-06-28

First public foundation release. This build focuses on the security-critical
core and the developer-facing proxy; the chat web UI is on the roadmap.

### Added

- **Key vault** (`@uag/crypto`): AES-256-GCM envelope encryption (per-record data
  key wrapped by a master key), AAD context binding, auth-tag tamper detection,
  and startup validation that refuses weak/missing master keys.
- **Security utilities** (`@uag/shared`): recursive log redaction, an SSRF guard
  with IPv4/IPv6 private-range detection and DNS-resolving URL validation, zod
  schemas for every API boundary, and a typed error hierarchy.
- **Virtual keys** (`@uag/shared`): mint/hash (SHA-256, plaintext never stored)
  with constant-time verification, plus enforcement rules for expiry, revocation,
  model allow-lists, and spend caps.
- **Provider adapters** (`@uag/providers`): a common `ProviderAdapter` interface
  with OpenAI and Anthropic implementations, streaming (SSE) normalization to the
  OpenAI shape, and a sourced/dated cost table (unknown models return `null`, not
  a fabricated cost).
- **Data model** (`@uag/db`): Prisma schema for users, orgs, sessions, encrypted
  provider credentials, virtual keys, an immutable audit log, usage records,
  projects/conversations/messages, budget alerts, and invites; plus an initial
  SQL migration.
- **Gateway** (`apps/gateway`): a Fastify service exposing an OpenAI-compatible
  `POST /v1/chat/completions` (JSON + streaming) and `GET /v1/models`, with bearer
  virtual-key auth, per-key and per-IP token-bucket rate limiting, spend-cap and
  expiry enforcement *before* the upstream call, credential decryption with audit
  logging, usage metering, and secure response headers. Ships with in-memory and
  Postgres-backed store implementations.
- **Worker** (`apps/worker`): cron-style jobs for expiring keys, rolling up usage,
  and evaluating budget alerts.
- **Tooling**: pnpm workspace, strict TypeScript, ESLint, Prettier, Vitest (176
  tests), GitHub Actions CI, Docker + docker-compose (dev + prod overlay).

### Notes

- **License**: shipped under **MIT** to maximize adoption. If preventing a
  competitor from offering this as a closed paid SaaS without contributing back
  is a priority, **AGPL-3.0** is the alternative to consider — this was an
  explicit choice, not a default.
- The container build and the live end-to-end flow against real provider APIs
  were not executed in the environment this release was assembled in; see the
  README for what is verified vs. pending.

### Roadmap

- Chat workspace web UI (`apps/web`), session auth (email/password + OAuth).
- Remaining provider adapters (Google, Mistral, Groq, Cohere, OpenRouter, Azure
  OpenAI, Bedrock, xAI, DeepSeek, Together, Perplexity, Ollama).
- Usage/cost analytics dashboards, teams/RBAC UI, Redis-backed distributed rate
  limiting, circuit breaker + failover, and an email/webhook budget notifier.

[0.1.0]: https://github.com/your-org/universal-ai-gateway/releases/tag/v0.1.0
