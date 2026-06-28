# API Reference — Gateway Proxy

The gateway speaks the OpenAI wire format. Point any OpenAI SDK at
`http://<host>:8080/v1` and authenticate with a gateway **virtual key**.

## Authentication

Send the virtual key as a bearer token:

```
Authorization: Bearer uag_live_xxxxxxxxxxxxxxxxxxxx
```

Missing/invalid/expired/revoked keys return `401` (with `WWW-Authenticate: Bearer`).

## `POST /v1/chat/completions`

OpenAI-compatible chat completion. Request body (validated):

| Field               | Type                  | Notes                              |
| ------------------- | --------------------- | ---------------------------------- |
| `model`             | string (required)     | Routed to a provider by prefix.    |
| `messages`          | array (required, ≥1)  | `{ role, content, name?, tool_call_id? }` |
| `temperature`       | number 0–2            | optional                           |
| `top_p`             | number 0–1            | optional                           |
| `max_tokens`        | int > 0               | optional                           |
| `stop`              | string \| string[]    | optional                           |
| `stream`            | boolean               | optional; SSE when `true`          |
| `n`                 | int 1–8               | optional                           |
| `presence_penalty`  | number -2–2           | optional                           |
| `frequency_penalty` | number -2–2           | optional                           |

**Non-streaming** returns a standard `chat.completion` object with `choices` and
`usage`. **Streaming** (`"stream": true`) returns `text/event-stream` with
`chat.completion.chunk` events, terminated by `data: [DONE]`.

```bash
curl http://localhost:8080/v1/chat/completions \
  -H "Authorization: Bearer uag_live_your_key" \
  -H "Content-Type: application/json" \
  -d '{ "model": "gpt-4o-mini", "messages": [{ "role": "user", "content": "Hi" }] }'
```

## `GET /v1/models`

Lists the models available to the virtual key, aggregated across its provider
credentials (filtered by the key's allow-list, if any):

```json
{ "object": "list", "data": [{ "id": "gpt-4o", "object": "model", "owned_by": "openai" }] }
```

## `GET /healthz`

Liveness probe → `200 { "status": "ok" }`.

## Errors

Errors use a consistent body: `{ "error": { "code": "...", "message": "..." } }`.

| HTTP | `code`                | When                                            |
| ---- | --------------------- | ----------------------------------------------- |
| 400  | `VALIDATION_ERROR`    | Request body failed schema validation.          |
| 400  | `SSRF_BLOCKED`        | A configured base URL targeted a private range. |
| 401  | `UNAUTHORIZED`        | Missing/invalid virtual key.                    |
| 401  | `KEY_EXPIRED`         | Virtual key past its expiry.                    |
| 401  | `KEY_INACTIVE`        | Virtual key revoked.                            |
| 401  | `PROVIDER_AUTH`       | Upstream rejected the stored credential.        |
| 402  | `SPEND_CAP_EXCEEDED`  | Key's spend cap reached (checked pre-flight).   |
| 403  | `FORBIDDEN`           | Model not in the key's allow-list.              |
| 404  | `NOT_FOUND`           | No usable credential for the request.           |
| 429  | `RATE_LIMITED`        | Per-key or per-IP limit hit (`Retry-After` set).|
| 502  | `PROVIDER_ERROR`      | Upstream provider error.                        |
| 500  | `INTERNAL`            | Unexpected server error.                        |

## Rate limiting

Token buckets are enforced per virtual key (`RATE_LIMIT_PER_KEY`) and per IP
(`RATE_LIMIT_PER_IP`) over `RATE_LIMIT_WINDOW_SECONDS`. A `429` response includes
a `Retry-After` header (seconds).
