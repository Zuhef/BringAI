/**
 * Log redaction utilities.
 *
 * Security requirement (§7): provider API keys, virtual keys, and other secrets
 * must never appear in server logs, client-facing errors, or analytics events.
 * Pass any object that may contain secrets through {@link redact} before logging.
 */

export const REDACTED = '[REDACTED]';

/** Object keys whose values are always scrubbed, matched case-insensitively. */
const SENSITIVE_KEY_PATTERN =
  /(authorization|api[-_]?key|x[-_]?api[-_]?key|secret|password|passwd|token|cookie|set[-_]?cookie|client[-_]?secret|access[-_]?key|secret[-_]?access[-_]?key|private[-_]?key|session[-_]?secret|master[-_]?encryption[-_]?key|bearer)/i;

/** Patterns that match secret-looking values inside free-text strings. */
const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, // Anthropic
  /sk-[A-Za-z0-9_-]{16,}/g, // OpenAI-style
  /uag_(?:live|test)_[A-Za-z0-9_-]{8,}/g, // gateway virtual keys
  /Bearer\s+[A-Za-z0-9._-]{8,}/gi, // bearer tokens
  /AKIA[0-9A-Z]{16}/g, // AWS access key id
  /gh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /xai-[A-Za-z0-9]{16,}/g, // xAI
  /AIza[0-9A-Za-z_-]{20,}/g, // Google API key
  /gsk_[A-Za-z0-9]{20,}/g, // Groq
];

/**
 * Mask a secret for display, e.g. `sk-proj-ABCDEFG...WXYZ` -> `sk-...WXYZ`.
 * Values too short to safely partially reveal are fully masked.
 */
export function maskSecret(value: string, visibleStart = 3, visibleEnd = 4): string {
  if (value.length === 0) return '';
  if (value.length <= visibleStart + visibleEnd) return '****';
  return `${value.slice(0, visibleStart)}...${value.slice(value.length - visibleEnd)}`;
}

/** Replace any secret-looking substrings in a string with {@link REDACTED}. */
export function redactString(input: string): string {
  let output = input;
  for (const pattern of SECRET_VALUE_PATTERNS) {
    output = output.replace(pattern, REDACTED);
  }
  return output;
}

export interface RedactOptions {
  /** Maximum nesting depth before truncating. */
  maxDepth?: number;
}

/**
 * Return a deep, redacted copy of `value` that is safe to log:
 * - values under sensitive keys are replaced wholesale,
 * - string values are scanned for secret patterns,
 * - circular references and excessive depth are handled gracefully.
 * The input object is never mutated.
 */
export function redact<T>(value: T, options: RedactOptions = {}): T {
  const maxDepth = options.maxDepth ?? 8;
  const seen = new WeakSet<object>();

  const walk = (val: unknown, depth: number): unknown => {
    if (val === null || val === undefined) return val;

    const t = typeof val;
    if (t === 'string') return redactString(val as string);
    if (t === 'number' || t === 'boolean' || t === 'bigint') return val;
    if (t === 'function') return '[Function]';
    if (t === 'symbol') return (val as symbol).toString();

    if (val instanceof Date) return val;
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(val)) return '[Buffer]';

    if (depth >= maxDepth) return '[Truncated]';

    if (t === 'object') {
      const obj = val as object;
      if (seen.has(obj)) return '[Circular]';
      seen.add(obj);

      if (obj instanceof Error) {
        return { name: obj.name, message: redactString(obj.message) };
      }
      if (Array.isArray(obj)) {
        return obj.map((item) => walk(item, depth + 1));
      }
      if (obj instanceof Map) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of obj.entries()) {
          const key = String(k);
          out[key] = SENSITIVE_KEY_PATTERN.test(key) ? REDACTED : walk(v, depth + 1);
        }
        return out;
      }
      if (obj instanceof Set) {
        return Array.from(obj.values()).map((item) => walk(item, depth + 1));
      }

      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        out[k] = SENSITIVE_KEY_PATTERN.test(k) ? REDACTED : walk(v, depth + 1);
      }
      return out;
    }

    return val;
  };

  return walk(value, 0) as T;
}

/** Convenience: redact a headers-like record (e.g. Authorization, Cookie). */
export function redactHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string | string[] | undefined> {
  const out: Record<string, string | string[] | undefined> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = REDACTED;
    } else if (typeof v === 'string') {
      out[k] = redactString(v);
    } else if (Array.isArray(v)) {
      out[k] = v.map((item) => redactString(item));
    } else {
      out[k] = v;
    }
  }
  return out;
}
