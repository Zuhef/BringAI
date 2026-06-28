import type { FastifyInstance } from 'fastify';

/**
 * Apply standard secure response headers (§7). The gateway is a pure JSON/SSE
 * API, so a strict, locked-down CSP is appropriate.
 */
export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
    reply.header('cross-origin-resource-policy', 'same-origin');
    return payload;
  });
}
