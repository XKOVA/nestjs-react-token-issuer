import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { providerIdSchema } from '@starter/contracts';
import { loadXKOVAInstallation } from '../config/xkova-origins.js';

const https = z.url().refine((value) => new URL(value).protocol === 'https:');
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const provider = z
  .object({
    /** `auth0`, `cognito`, or `oidc` for any other OpenID Connect provider; one record per ID. */
    id: providerIdSchema,
    issuer: https,
    providerNamespace: z.string().min(1).max(512),
    clientId: z.string().min(1),
    clientSecret: z.string().min(1),
    jwksUri: https,
    applicationId: z.uuid(),
    publishableKey: z.string().min(20),
    apiKey: z.string().startsWith('xkv_test_'),
    applicationConfigVersion: z.number().int().positive(),
  })
  .strict();
/** Private selection is exact and sandbox-only; this is not a general token proxy. */
export const holderSelection = z
  .object({
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    relayApiKey: z.string().startsWith('xkv_test_'),
    tokenId: z.string().regex(/^ctk_[A-Za-z0-9]{22}$/),
    chainId: z.uuid(),
    chainRef: z.literal('eip155:43113'),
    tokenAddress: address,
    forwarderAddress: address,
    forwarderName: z.string().min(1).max(128),
    forwarderVersion: z.string().min(1).max(32),
    providers: z.array(provider).min(1).max(3),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      new Set(value.providers.map((p) => p.id)).size !== value.providers.length
    )
      context.addIssue({
        code: 'custom',
        message: 'Provider IDs must be unique',
      });
    if (value.providers.some((p) => p.apiKey === value.relayApiKey))
      context.addIssue({
        code: 'custom',
        message: 'Member and relay credentials must be distinct',
      });
  });
export type HolderProvider = z.infer<typeof provider>;
export type HolderSettings = z.infer<typeof holderSelection> & {
  origin: 'https://localhost:5646';
  starter: 'token-issuer-holder';
  databaseUrl: string;
  encryptionKey: Buffer;
  csrfSecret: Buffer;
  /** Exact XKOVA API origin, validated against the built-in and configured allowlist. */
  apiUrl: string;
  /** Built-in origins plus `XKOVA_ALLOWED_API_ORIGINS`. */
  allowedApiOrigins: readonly string[];
  /** Exact XKOVA-hosted signing origin (`XKOVA_SIGNING_ORIGIN`, default `https://sign.xkova.com`). */
  signingOrigin: string;
};
/**
 * Loads confidential holder-only settings. Production endpoints, production keys and arbitrary application origins fail closed.
 * Reads `HOLDER_API_URL`, optional `XKOVA_ALLOWED_API_ORIGINS` and optional `XKOVA_SIGNING_ORIGIN`.
 */
export async function loadHolderSettings(
  env: NodeJS.ProcessEnv,
): Promise<HolderSettings> {
  const schema = z
    .object({
      APP_MODE: z.literal('sandbox'),
      HOLDER_ORIGIN: z.literal('https://localhost:5646'),
      HOLDER_DATABASE_URL: z.string().min(1),
      HOLDER_CONFIG_FILE: z.string().min(1),
      HOLDER_RECORD_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/),
      HOLDER_CSRF_SECRET: z.string().regex(/^[a-f0-9]{64}$/),
      HOLDER_API_URL: z.string().min(1),
    })
    .safeParse(env);
  if (!schema.success)
    throw new Error(
      'Incomplete holder sandbox configuration; see docs/holder-integration.md',
    );
  const installation = loadXKOVAInstallation(env, 'HOLDER_API_URL');
  let selection: z.infer<typeof holderSelection>;
  try {
    selection = holderSelection.parse(
      JSON.parse(await readFile(schema.data.HOLDER_CONFIG_FILE, 'utf8')),
    );
  } catch {
    throw new Error('Invalid private holder configuration file');
  }
  return {
    ...selection,
    origin: schema.data.HOLDER_ORIGIN,
    starter: 'token-issuer-holder',
    databaseUrl: schema.data.HOLDER_DATABASE_URL,
    apiUrl: installation.apiUrl,
    allowedApiOrigins: installation.allowedApiOrigins,
    signingOrigin: installation.signingOrigin,
    encryptionKey: Buffer.from(schema.data.HOLDER_RECORD_ENCRYPTION_KEY, 'hex'),
    csrfSecret: Buffer.from(schema.data.HOLDER_CSRF_SECRET, 'hex'),
  };
}
