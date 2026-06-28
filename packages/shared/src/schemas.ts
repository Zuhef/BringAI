import { z } from 'zod';
import { PROVIDER_IDS } from './constants';

/**
 * zod schemas for validating untrusted input at every API boundary (§7).
 * Inferred input types are exported with an `Input` suffix to avoid clashing
 * with the normalized runtime types in `./types`.
 */

export const providerIdSchema = z.enum(PROVIDER_IDS);

export const chatRoleSchema = z.enum(['system', 'user', 'assistant', 'tool']);

export const chatMessageSchema = z.object({
  role: chatRoleSchema,
  content: z.string(),
  name: z.string().max(128).optional(),
  tool_call_id: z.string().max(256).optional(),
});

/**
 * Validates an incoming OpenAI-compatible chat completion request.
 * Unknown keys are stripped (zod default) so the proxy forwards only a vetted
 * parameter set upstream.
 */
export const chatCompletionRequestSchema = z.object({
  model: z.string().min(1).max(256),
  messages: z.array(chatMessageSchema).min(1).max(2000),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  max_tokens: z.number().int().positive().max(200_000).optional(),
  stop: z.union([z.string().max(256), z.array(z.string().max(256)).max(4)]).optional(),
  stream: z.boolean().optional(),
  n: z.number().int().min(1).max(8).optional(),
  presence_penalty: z.number().min(-2).max(2).optional(),
  frequency_penalty: z.number().min(-2).max(2).optional(),
  user: z.string().max(256).optional(),
});

export type ChatCompletionRequestInput = z.infer<typeof chatCompletionRequestSchema>;

export const credentialScopeSchema = z.enum(['personal', 'org']);

export const credentialCreateSchema = z
  .object({
    provider: providerIdSchema,
    label: z.string().min(1).max(120),
    apiKey: z.string().min(1).max(8192),
    baseUrl: z.string().url().max(2048).optional(),
    scope: credentialScopeSchema.default('personal'),
  })
  .strict();

export type CredentialCreateInput = z.infer<typeof credentialCreateSchema>;

export const failoverConfigSchema = z.object({
  enabled: z.boolean().default(false),
  fallbackModel: z.string().min(1).max(256).optional(),
});

export const virtualKeyCreateSchema = z
  .object({
    name: z.string().min(1).max(120),
    credentialIds: z.array(z.string().uuid()).min(1).max(50),
    spendCapUsd: z.number().positive().max(1_000_000).optional(),
    expiresAt: z.coerce.date().min(new Date(0)).optional(),
    allowedModels: z.array(z.string().min(1).max(256)).max(500).optional(),
    failover: failoverConfigSchema.optional(),
  })
  .strict();

export type VirtualKeyCreateInput = z.infer<typeof virtualKeyCreateSchema>;

export const signupSchema = z
  .object({
    email: z.string().email().max(320),
    password: z.string().min(12).max(256),
    name: z.string().min(1).max(120).optional(),
  })
  .strict();

export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z
  .object({
    email: z.string().email().max(320),
    password: z.string().min(1).max(256),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
