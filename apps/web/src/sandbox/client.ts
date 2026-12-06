import { z } from 'zod';
import {
  exactHttpsOrigin,
  ledgerWorkView,
  providerIdSchema,
  sandboxApiOrigin,
} from '@starter/contracts';

const id = z.string().min(1).max(128),
  uint = z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .max(78);
const nullable = z.string().nullable();
export const sessionSchema = z
  .object({
    signedIn: z.literal(true),
    staffId: id,
    roles: z.array(z.string().max(512)).max(100),
    expiresAt: z.string().datetime(),
    csrf: z.string().min(20).max(512),
  })
  .strict()
  .nullable();
export type WorkforceSession = z.infer<typeof sessionSchema>;
export const runtimeSchema = z
  .object({
    mode: z.literal('sandbox'),
    starter: z.enum(['treasury', 'token-issuer']),
    identity: z.literal('workforce'),
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    provider: providerIdSchema,
    apiOrigin: sandboxApiOrigin,
    signingOrigin: exactHttpsOrigin,
    liveQualification: z.literal('unverified'),
  })
  .strict();
const proposal = z
  .object({
    id,
    kind: z.enum([
      'transfer',
      'add_signer',
      'remove_signer',
      'change_threshold',
    ]),
    to: z.string(),
    amount: nullable,
    state: z.string(),
    threshold: z.number().int(),
    signatures: z.number().int(),
    thresholdMet: z.boolean(),
    nonce: uint,
    digest: z.string(),
    confirmedAt: nullable,
    transactionHash: nullable,
  })
  .strict();
const tokenOperation = z
  .object({
    id,
    kind: z.string(),
    status: z.string(),
    to: nullable,
    amount: nullable,
    threshold: z.number().int(),
    signatures: z.number().int(),
    thresholdMet: z.boolean(),
    digest: nullable,
    transactionHash: nullable,
  })
  .strict();
const vault = z
  .object({
    id,
    name: z.string(),
    address: z.string(),
    state: z.string(),
    chainRef: z.string(),
    threshold: z.number().int(),
    balances: z.array(
      z
        .object({
          assetId: id,
          symbol: z.string(),
          decimals: z.number().int().min(0).max(255),
          raw: uint,
          formatted: z.string(),
          available: z.boolean(),
        })
        .strict(),
    ),
    assets: z.array(
      z
        .object({
          id,
          symbol: z.string(),
          decimals: z.number().int().min(0).max(255),
        })
        .strict(),
    ),
    proposals: z.array(proposal),
  })
  .strict();
const nonce = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const wireBlocker = z
  .object({
    operationId: id.nullable(),
    tokenId: id.nullable(),
    kind: z.string().max(64).nullable(),
    transferId: id.nullable(),
    vaultId: id.nullable(),
    safeNonce: nonce,
  })
  .strict();
/** Server-derived access-registry attachment state; mint is offered only when `mintAvailable` is true. */
const registry = z
  .object({
    accessControl: z.enum(['allowlist', 'denylist']).nullable(),
    address: nullable,
    state: z.enum([
      'not_configured',
      'pending_build',
      'waiting',
      'awaiting_signature',
      'executing',
      'attached',
      'unattached',
      'unverified',
    ]),
    operationId: id.nullable(),
    waitingOn: wireBlocker.nullable(),
    message: z.string().max(400),
  })
  .strict();
export type RegistryWire = z.infer<typeof registry>;
const token = z
  .object({
    id,
    name: z.string(),
    symbol: z.string(),
    decimals: z.number().int().min(0).max(255).nullable(),
    status: z.string(),
    address: nullable,
    chainRef: z.string(),
    registry,
    mintAvailable: z.boolean(),
    operations: z.array(tokenOperation),
  })
  .strict();
/** Safe projection of a `tokenization_safe_nonce_blocked` refusal, naming what holds lower Safe nonces. */
export const buildBlockedSchema = z
  .object({
    operations: z
      .array(
        z
          .object({
            operationId: id,
            tokenId: id.nullable(),
            tokenName: z.string().max(120).optional(),
            kind: z.string().max(64).nullable(),
            safeNonce: nonce,
          })
          .strict(),
      )
      .max(50),
    transfers: z
      .array(
        z
          .object({ transferId: id, vaultId: id.nullable(), safeNonce: nonce })
          .strict(),
      )
      .max(50),
    unreservedSafeNonces: z.array(nonce).max(50),
    truncated: z.boolean(),
    deployPreflight: z.literal(true).optional(),
  })
  .strict();
export type BuildBlocked = z.infer<typeof buildBlockedSchema>;
export const snapshotSchema = z
  .object({
    workspace: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('treasury'),
          wallets: z.array(vault),
          hasMore: z.boolean(),
        })
        .strict(),
      z
        .object({
          kind: z.literal('issuer'),
          tokens: z.array(token),
          hasMore: z.boolean(),
        })
        .strict(),
    ]),
    wallets: z.array(
      z
        .object({
          id,
          address: nullable,
          state: z.string(),
          providerResolution: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type WorkforceSnapshot = z.infer<typeof snapshotSchema>;
export const workSchema = z
  .object({
    reference: z.uuid(),
    state: z.enum([
      'prepared',
      'requesting',
      'authorization_required',
      'authorized',
      'completed',
      'unknown',
    ]),
    kind: z.enum([
      'product',
      'ledger',
      'provision-wallet',
      'register-wallet',
      'admission',
      'signature',
    ]),
    request: z.unknown().optional(),
    action: z
      .object({
        operation: z.string(),
        digest: z.string(),
        expiresAt: z.string().datetime(),
      })
      .strict()
      .optional(),
    result: z.unknown().optional(),
    ledger: ledgerWorkView.optional(),
  })
  .strict();
export type SavedWork = z.infer<typeof workSchema>;

/** Reads fail fast enough to offer a refresh; the page keeps whatever it already shows. */
export const READ_TIMEOUT_MS = 20_000;
/**
 * Mutations wait for real platform latency (accepted staff mutations have taken over 11 seconds).
 * The BFF's own upstream deadline (55 seconds) is shorter, so it answers before the browser gives up.
 */
export const MUTATION_TIMEOUT_MS = 60_000;

/** Bounded server codes the UI may act on; any other body is reduced to its HTTP status. */
const KNOWN_CODES = new Set([
  'HUMAN_AUTHORIZATION_REQUIRED',
  'RESOURCE_UNRESOLVED',
  'SESSION_ENDED',
  'UPSTREAM_UNAVAILABLE',
  'LOCAL_STATE_BUSY',
  'STAFF_MPC_PROVISIONING_PENDING',
  'WORKFORCE_BINDING_MISMATCH',
  'TOKEN_BUILD_BLOCKED',
  'TOKEN_SYMBOL_RESERVED',
  'TOKEN_REGISTRY_NOT_ATTACHED',
]);

/** Safe BFF failure: no raw upstream response, proof, admission or provider message is retained. */
export class WorkforceRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly workReference?: string,
    readonly retryAfterMs?: number,
    readonly blocked?: BuildBlocked,
  ) {
    super(
      blocked?.deployPreflight
        ? 'The selected Safe has unsigned operations on tokens visible to this staff session. Finish them before deploying.'
        : code === 'TOKEN_BUILD_BLOCKED'
          ? 'XKOVA refused this token operation because an earlier entry on the same Control Safe is unsigned or unexecuted. Nothing was reserved.'
          : code === 'TOKEN_SYMBOL_RESERVED'
            ? 'This symbol belongs to a registered asset on the selected network. Close the saved request from its receipt, then deploy with a different symbol.'
            : code === 'TOKEN_REGISTRY_NOT_ATTACHED'
              ? 'Sign and confirm the Attach Access Registry operation before minting. Nothing was sent.'
              : code === 'RESOURCE_UNRESOLVED'
                ? 'An existing unresolved request blocks another change to this resource. Ask its owner to reconcile it.'
                : code === 'HUMAN_AUTHORIZATION_REQUIRED'
                  ? 'Fresh authorization is required for this exact request.'
                  : code === 'SESSION_ENDED'
                    ? 'Your session ended. Sign in again.'
                    : code === 'UPSTREAM_UNAVAILABLE'
                      ? 'This information is temporarily unavailable. Wait before refreshing.'
                      : code === 'WORKFORCE_BINDING_MISMATCH'
                        ? 'This staff session does not match the configured application registration. Ask the administrator to check the application configuration.'
                        : status === 401
                          ? 'Sign in again before continuing.'
                          : status === 403
                            ? 'This staff session is not allowed to perform that action.'
                            : 'The request could not be verified. Refresh the saved state before retrying.',
    );
  }
}

/**
 * No response arrived (deadline or dropped connection). For a mutation the outcome is unknown:
 * re-read the saved request and resource and continue from their real state; never submit it again.
 */
export class WorkforceRequestInterrupted extends Error {
  constructor(
    readonly mutation: boolean,
    readonly reason: 'timeout' | 'network',
  ) {
    super(
      mutation
        ? 'The connection ended before the result arrived. Checking the saved state.'
        : 'This information did not load in time. Refresh the existing state to retry.',
    );
    this.name = 'WorkforceRequestInterrupted';
  }
}

function retryAfterMs(value: string | null) {
  if (!value) return undefined;
  if (/^\d{1,10}$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

/**
 * Same-origin application requests only. Mutations never retry, follow redirects or accept authority
 * selectors. Reads have a 20 second budget and mutations 60 seconds. A caller's own abort is rethrown
 * as is; a deadline or dropped connection becomes `WorkforceRequestInterrupted`.
 */
export async function workforceRequest(
  path: string,
  options: {
    csrf?: string;
    body?: unknown;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {},
) {
  if (!/^\/api\/workforce\/[A-Za-z0-9_/-]+$/.test(path))
    throw new Error('Unsupported workforce request path');
  const mutation = options.body !== undefined;
  const deadline = new AbortController();
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      deadline.abort();
    },
    options.timeoutMs ?? (mutation ? MUTATION_TIMEOUT_MS : READ_TIMEOUT_MS),
  );
  const forward = () => deadline.abort(options.signal?.reason);
  if (options.signal?.aborted) forward();
  options.signal?.addEventListener('abort', forward);
  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(path, {
      method: mutation ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: deadline.signal,
      headers: {
        ...(mutation ? { 'Content-Type': 'application/json' } : {}),
        ...(options.csrf ? { 'X-Workforce-CSRF': options.csrf } : {}),
      },
      ...(mutation ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (error) {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forward);
    if (options.signal?.aborted) throw error;
    throw new WorkforceRequestInterrupted(
      mutation,
      timedOut ? 'timeout' : 'network',
    );
  }
  if (!response.ok) {
    let workReference: string | undefined;
    let blocked: BuildBlocked | undefined;
    let code = `HTTP_${response.status}`;
    try {
      const raw = await response.json();
      if (KNOWN_CODES.has(raw?.code)) {
        code = raw.code;
        workReference = z.uuid().safeParse(raw.workReference).success
          ? raw.workReference
          : undefined;
        if (code === 'TOKEN_BUILD_BLOCKED') {
          const parsed = buildBlockedSchema.safeParse(raw.blocked);
          blocked = parsed.success
            ? parsed.data
            : {
                operations: [],
                transfers: [],
                unreservedSafeNonces: [],
                truncated: true,
              };
        }
      }
    } catch {
      /* Unexpected proxy bodies never reach the UI. */
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', forward);
    }
    throw new WorkforceRequestError(
      response.status,
      code,
      workReference,
      retryAfterMs(response.headers.get('Retry-After')),
      blocked,
    );
  }
  let body: string;
  try {
    if (response.status === 204) return null;
    body = await response.text();
  } catch (error) {
    if (options.signal?.aborted) throw error;
    // The server answered but its result body was lost: the outcome is still unknown to this page.
    throw new WorkforceRequestInterrupted(
      mutation,
      timedOut ? 'timeout' : 'network',
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forward);
  }
  if (body.length > 1_048_576)
    throw new Error('The application response is too large');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error('The application response is invalid');
  }
}

/** Exact decimal-to-base-unit conversion from verified resource precision. No rounding or number arithmetic. */
export function workforceUnits(value: string, decimals: number): string {
  if (
    !Number.isInteger(decimals) ||
    decimals < 0 ||
    decimals > 36 ||
    !/^(0|[1-9][0-9]{0,77})(\.[0-9]+)?$/.test(value)
  )
    throw new Error('Use a positive decimal amount supported by this asset.');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > decimals)
    throw new Error('The amount has more precision than this asset supports.');
  const units =
    BigInt(whole!) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0') || '0');
  if (units <= 0n || units >= 1n << 256n)
    throw new Error('The amount is outside the supported range.');
  return units.toString();
}
