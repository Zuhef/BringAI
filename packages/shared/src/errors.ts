export type AppErrorCode =
  | 'VALIDATION_ERROR'
  | 'SSRF_BLOCKED'
  | 'PROVIDER_ERROR'
  | 'PROVIDER_AUTH'
  | 'RATE_LIMITED'
  | 'SPEND_CAP_EXCEEDED'
  | 'KEY_EXPIRED'
  | 'KEY_INACTIVE'
  | 'NOT_FOUND'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'INTERNAL';

export interface ClientErrorBody {
  error: {
    code: AppErrorCode;
    message: string;
  };
}

/**
 * Base application error. `message` must never contain secrets — it is safe to
 * return to clients and to log. Put sensitive diagnostics in server logs only,
 * after passing them through the redaction utility.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(code: AppErrorCode, message: string, statusCode = 500, details?: unknown) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }

  /** Body safe to send to API clients — never includes `details` or stack. */
  toClientBody(): ClientErrorBody {
    return { error: { code: this.code, message: this.message } };
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details?: unknown) {
    super('VALIDATION_ERROR', message, 400, details);
  }
}

export class SsrfBlockedError extends AppError {
  constructor(message = 'Request to the configured URL is not allowed') {
    super('SSRF_BLOCKED', message, 400);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super('UNAUTHORIZED', message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have access to this resource') {
    super('FORBIDDEN', message, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super('NOT_FOUND', message, 404);
  }
}

export class ProviderError extends AppError {
  /** HTTP status returned by the upstream provider, if any. */
  readonly providerStatus?: number;

  constructor(message: string, providerStatus?: number, isAuth = false) {
    super(isAuth ? 'PROVIDER_AUTH' : 'PROVIDER_ERROR', message, isAuth ? 401 : 502);
    this.providerStatus = providerStatus;
  }
}

export class RateLimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, message = 'Rate limit exceeded') {
    super('RATE_LIMITED', message, 429);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class SpendCapExceededError extends AppError {
  constructor(message = 'Virtual key spend cap exceeded') {
    super('SPEND_CAP_EXCEEDED', message, 402);
  }
}

export class KeyExpiredError extends AppError {
  constructor(message = 'Virtual key has expired') {
    super('KEY_EXPIRED', message, 401);
  }
}

export class KeyInactiveError extends AppError {
  constructor(message = 'Virtual key is inactive or has been revoked') {
    super('KEY_INACTIVE', message, 401);
  }
}
