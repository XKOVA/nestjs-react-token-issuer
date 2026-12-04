import { ConflictException } from '@nestjs/common';
import { XKOVAApiError } from '@xkova/sdk';
import type { components } from '@xkova/sdk/types';
import { z } from 'zod';

type Token = Pick<
  components['schemas']['CustomerToken'],
  | 'access_control'
  | 'access_registry_proxy_address'
  | 'access_registry_wire_waiting_on'
>;
type Operation = Pick<
  components['schemas']['TokenizationOperation'],
  'id' | 'kind' | 'status' | 'access_registry_proxy_address'
>;

/**
 * Where the token's access-registry attachment stands, derived only from the XKOVA token read and its
 * operations list.
 *
 * - `not_configured`: the token has no access registry, so there is nothing to attach.
 * - `pending_build`: a registry is recorded but XKOVA has not built its `set_policy` attachment yet.
 * - `waiting`: XKOVA defers the attachment behind an earlier Safe nonce (`waitingOn` names it).
 * - `awaiting_signature`: the `set_policy` operation exists and needs the Control Safe owners' signatures.
 * - `executing`: the signed attachment is with the relayer; its outcome is not confirmed yet.
 * - `attached`: XKOVA reports the attachment operation `confirmed`.
 * - `unattached`: the attachment ended `failed` or `reverted`; XKOVA does not build it again.
 */
export type RegistryWireState =
  | 'not_configured'
  | 'pending_build'
  | 'waiting'
  | 'awaiting_signature'
  | 'executing'
  | 'attached'
  | 'unattached';

const resourceId = z.string().regex(/^[A-Za-z0-9_]{1,64}$/);
const operationKind = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);
const safeNonce = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Safe projection of the lowest-nonce entry the attachment waits on. Exactly one of operation/transfer is set. */
export const wireBlocker = z
  .object({
    operationId: resourceId.nullable(),
    tokenId: resourceId.nullable(),
    kind: operationKind.nullable(),
    transferId: resourceId.nullable(),
    vaultId: resourceId.nullable(),
    safeNonce,
  })
  .strict();
export type WireBlocker = z.infer<typeof wireBlocker>;

/** Projects `access_registry_wire_waiting_on`; a malformed value is reported as unknown (null), never trusted. */
export function projectWireBlocker(
  value: Token['access_registry_wire_waiting_on'],
): WireBlocker | null {
  if (!value) return null;
  const parsed = wireBlocker.safeParse({
    operationId: value.operation_id,
    tokenId: value.customer_token_id,
    kind: value.kind,
    transferId: value.transfer_id,
    vaultId: value.vault_id,
    safeNonce: value.safe_nonce,
  });
  return parsed.success &&
    (parsed.data.operationId === null) !== (parsed.data.transferId === null)
    ? parsed.data
    : null;
}

/**
 * Derives the attachment state and whether a mint may be offered. A mint is offered only when the token has
 * no registry or its `set_policy` attachment is confirmed: since 25 November 2026 XKOVA refuses a build
 * behind an unsigned operation on the same Safe, and a mint built before the attachment would also take the
 * Safe nonce the attachment needs.
 *
 * @param token The current XKOVA token read (single-token `retrieve`, which carries `access_registry_wire_waiting_on`).
 * @param operations The token's operations, newest first, as `tokenization.listOperations` returns them.
 */
export function registryWire(token: Token, operations: readonly Operation[]) {
  const registry = token.access_registry_proxy_address?.toLowerCase() ?? null;
  const configured = registry !== null || token.access_control !== null;
  if (!configured)
    return {
      state: 'not_configured' as RegistryWireState,
      operationId: null,
      waitingOn: null,
      mintAvailable: true,
    };
  // The attachment for the CURRENT registry; a newest-first list means the first match is the latest.
  const wire = registry
    ? operations.find(
        (op) =>
          op.kind === 'set_policy' &&
          op.access_registry_proxy_address?.toLowerCase() === registry,
      )
    : undefined;
  let state: RegistryWireState;
  if (!wire)
    state = token.access_registry_wire_waiting_on ? 'waiting' : 'pending_build';
  else if (wire.status === 'pending_sign') state = 'awaiting_signature';
  else if (wire.status === 'confirmed') state = 'attached';
  else if (wire.status === 'failed' || wire.status === 'reverted')
    state = 'unattached';
  // `submission_pending`, `relayed` and any status this release does not know stay unresolved.
  else state = 'executing';
  return {
    state,
    operationId: wire ? resourceId.parse(wire.id) : null,
    waitingOn:
      state === 'waiting'
        ? projectWireBlocker(token.access_registry_wire_waiting_on)
        : null,
    mintAvailable: state === 'attached',
  };
}

const WIRE_MESSAGES: Record<RegistryWireState, string> = {
  not_configured: '',
  attached: '',
  pending_build:
    'XKOVA has not built the access-registry attachment for this token yet. Refresh existing state; mint becomes available after the attachment is signed and confirmed.',
  waiting:
    'The access-registry attachment waits behind an earlier entry on the same Control Safe. Sign and execute, or cancel, that entry first.',
  awaiting_signature:
    'Sign the Attach Access Registry operation with the Control Safe owners before minting.',
  executing:
    'The access-registry attachment is executing. Refresh existing state until XKOVA reports it confirmed.',
  unattached:
    'The access-registry attachment ended without confirmation and XKOVA does not build it again. Mint stays unavailable in this starter; ask the XKOVA administrator how to proceed.',
};

/** A mint was requested before the token's access registry is attached. Nothing was sent to XKOVA. */
export class RegistryWireRequired extends ConflictException {
  readonly code = 'TOKEN_REGISTRY_NOT_ATTACHED';
  constructor(readonly state: RegistryWireState) {
    super(WIRE_MESSAGES[state] || 'The access registry is not attached.');
  }
}

/** Plain-language explanation for a state, empty when mint is available. */
export function registryWireMessage(state: RegistryWireState) {
  return WIRE_MESSAGES[state];
}

/** Safe browser projection of a `tokenization_safe_nonce_blocked` refusal. */
export const buildBlocked = z
  .object({
    operations: z
      .array(
        z
          .object({
            operationId: resourceId,
            tokenId: resourceId.nullable(),
            kind: operationKind.nullable(),
            safeNonce,
          })
          .strict(),
      )
      .max(50),
    transfers: z
      .array(
        z
          .object({
            transferId: resourceId,
            vaultId: resourceId.nullable(),
            safeNonce,
          })
          .strict(),
      )
      .max(50),
    unreservedSafeNonces: z.array(safeNonce).max(50),
    truncated: z.boolean(),
  })
  .strict();
export type BuildBlocked = z.infer<typeof buildBlocked>;

const rawBlocked = z
  .object({
    blocking_operations: z
      .array(
        z
          .object({
            operation_id: z.unknown(),
            customer_token_id: z.unknown().optional(),
            kind: z.unknown().optional(),
            safe_nonce: z.unknown(),
          })
          .passthrough(),
      )
      .optional(),
    blocking_transfers: z
      .array(
        z
          .object({
            transfer_id: z.unknown(),
            vault_id: z.unknown().optional(),
            safe_nonce: z.unknown(),
          })
          .passthrough(),
      )
      .optional(),
    unreserved_safe_nonces: z.array(z.unknown()).optional(),
    blocking_truncated: z.unknown().optional(),
  })
  .passthrough();

/** Accepts a nonce reported as an integer or an exact decimal string. */
function nonce(value: unknown) {
  const text =
    typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  return /^(0|[1-9][0-9]{0,15})$/.test(text) ? Number(text) : Number.NaN;
}

/**
 * Maps a `tokenization_safe_nonce_blocked` 409 to the blocked state, naming the operations and treasury
 * transfers that hold lower Safe nonces and any nonce held by nothing. Returns null for any other error.
 * A malformed `details` still yields the blocked state with empty lists and `truncated: true`, so the page
 * never presents an unnamed refusal as a generic failure. The refusal reserved nothing; it is never retried.
 */
export function safeNonceBlocked(error: unknown): BuildBlocked | null {
  if (
    !(error instanceof XKOVAApiError) ||
    error.status !== 409 ||
    error.code !== 'tokenization_safe_nonce_blocked'
  )
    return null;
  const raw = rawBlocked.safeParse(error.details ?? {});
  if (!raw.success)
    return {
      operations: [],
      transfers: [],
      unreservedSafeNonces: [],
      truncated: true,
    };
  const value = raw.data;
  const projected = buildBlocked.safeParse({
    operations: (value.blocking_operations ?? []).map((op) => ({
      operationId: op.operation_id,
      tokenId: op.customer_token_id ?? null,
      kind: op.kind ?? null,
      safeNonce: nonce(op.safe_nonce),
    })),
    transfers: (value.blocking_transfers ?? []).map((t) => ({
      transferId: t.transfer_id,
      vaultId: t.vault_id ?? null,
      safeNonce: nonce(t.safe_nonce),
    })),
    unreservedSafeNonces: (value.unreserved_safe_nonces ?? []).map(nonce),
    truncated: value.blocking_truncated === true,
  });
  return projected.success
    ? projected.data
    : {
        operations: [],
        transfers: [],
        unreservedSafeNonces: [],
        truncated: true,
      };
}

/** True for the deploy refusal of a symbol owned by a registered asset on the same network. */
export function isSymbolReserved(error: unknown) {
  return (
    error instanceof XKOVAApiError &&
    error.status === 409 &&
    error.code === 'tokenization_symbol_reserved'
  );
}
