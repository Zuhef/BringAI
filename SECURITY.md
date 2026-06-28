# Security Policy

The Universal AI Gateway stores other people's provider API keys, so we take
security seriously. Thank you for helping keep it and its users safe.

## Supported versions

This project is pre-1.0; only the latest minor release receives security fixes.

| Version | Supported |
| ------- | --------- |
| 0.1.x   | ✅        |
| < 0.1   | ❌        |

## Reporting a vulnerability

**Please do not open a public issue for security vulnerabilities.**

Report privately through one of:

- GitHub → **Security** tab → **Report a vulnerability** (private advisory), or
- email **security@example.com** _(replace with your project's real address before publishing)_.

Please include: a description, reproduction steps or a proof of concept, affected
version/commit, and any suggested remediation. Do not include real provider keys
or other people's data in your report.

### What to expect

- Acknowledgement within **3 business days**.
- An initial assessment and severity rating within **7 business days**.
- Coordinated disclosure: we'll agree on a timeline and credit you (if you wish)
  once a fix is released.

## Scope

**In scope**

- The key vault / envelope encryption (`@uag/crypto`).
- The gateway proxy auth, virtual-key resolution, spend-cap/expiry enforcement,
  rate limiting, SSRF protection, and log redaction (`apps/gateway`, `@uag/shared`).
- Provider credential handling and the audit log.

**Out of scope**

- Vulnerabilities in third-party provider APIs themselves.
- Issues requiring a compromised host or a misconfigured `MASTER_ENCRYPTION_KEY`.
- The roadmap web UI (not yet implemented).

## Operator responsibilities

- Generate a strong, unique `MASTER_ENCRYPTION_KEY` and store it in a secrets
  manager. Losing it makes stored credentials unrecoverable; leaking it defeats
  encryption at rest.
- Terminate TLS in front of the gateway and worker.
- Keep dependencies updated (`pnpm audit` runs in CI).
