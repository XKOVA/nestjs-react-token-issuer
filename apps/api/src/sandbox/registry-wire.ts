import { ConflictException } from '@nestjs/common';
import { hasErrorCode, isSafeNonceBlocked } from '@xkova/sdk';
import type { components } from '@xkova/sdk/types';
import { z } from 'zod';

type Token = Pick<
  components['schemas']['CustomerToken'],
  | 'access_control'
  | 'access_registry_proxy_address'
  | 'access_registry_attachment'
  | 'access_registry_wire_waiting_on'
>;
type Operation = Pick<
  components['schemas']['TokenizationOperation'],
  'id' | 'kind' | 'status'
>;

/**
 * Where the token's access-registry attachment stands, as reported by the XKOVA token read.
 *
 * - `not_configured`: the token has no access registry, so there is nothing to attach.
 * - `pending_build`: a registry is recorded but XKOVA has not built its `set_policy` attachment yet.
 * - `waiting`: XKOVA defers the attachment behind an earlier Safe nonce (`waitingOn` names it).
 * - `awaiting_signature`: the `set_policy` operation exists and needs the Control Safe owners' signatures.
 * - `executing`: XKOVA reports a pending attachment without a current unsigned operation in the list.
 * - `attached`: the token read reports the registry attached.
 * - `unattached`: the token read reports a failed or cancelled attachment.
 * - `unverified`: the configured registry has no recognized attachment state in the response.
 */
export type RegistryWireState =
  | 'not_configured'
  | 'pending_build'
  | 'waiting'
  | 'awaiting_signature'
  | 'executing'
  | 'attached'
  | 'unattached'
  | 'unverified';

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
 * @param token The current single-token `retrieve` response.
 * @param operations Used only to identify the signing phase of the reported pending operation.
 */
export function registryWire(token: Token, operations: readonly Operation[]) {
  const attachment = token.access_registry_attachment;
  const parsedId = resourceId.nullable().safeParse(attachment?.operation_id);
  const operationId = parsedId.success ? parsedId.data : null;
  const configured =
    token.access_registry_proxy_address !== null ||
    token.access_control !== null;
  let state: RegistryWireState = 'unverified';
  let waitingOn: WireBlocker | null = null;
  switch (attachment?.state) {
    case 'not_applicable':
    case undefined:
      if (!configured) state = 'not_configured';
      break;
    case 'awaiting_wire':
      waitingOn = projectWireBlocker(token.access_registry_wire_waiting_on);
      state = waitingOn ? 'waiting' : 'pending_build';
      break;
    case 'pending':
      state = operations.some(
        (op) =>
          op.id === operationId &&
          op.kind === 'set_policy' &&
          op.status === 'pending_sign',
      )
        ? 'awaiting_signature'
        : 'executing';
      break;
    case 'attached':
      state = 'attached';
      break;
    case 'failed':
    case 'cancelled':
      state = 'unattached';
  }
  return {
    state,
    operationId,
    waitingOn,
    mintAvailable: state === 'attached' || state === 'not_configured',
  };
}

const WIRE_MESSAGES: Record<RegistryWireState, string> = {
  not_configured: '',
  attached: '',
  pending_build:
    'XKOVA has not built the access-registry attachment for this token yet. Refresh existing state; mint becomes available after the attachment is signed and confirmed.',
  waiting:
    'The access-registry attachment waits behind an earlier entry on the same Control Safe. Resolve the earlier entry in nonce order.',
  awaiting_signature:
    'Sign the Attach Access Registry operation with the Control Safe owners before minting.',
  executing:
    'XKOVA reports the access-registry attachment is pending. Refresh existing state for its latest status.',
  unattached:
    'The access-registry attachment ended without confirmation and XKOVA does not build it again. Mint stays unavailable in this starter; ask the XKOVA administrator how to proceed.',
  unverified:
    'XKOVA has not reported a recognized access-registry attachment state. Mint is unavailable until the token read confirms the attachment.',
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
            tokenName: z.string().max(120).optional(),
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
    deployPreflight: z.literal(true).optional(),
  })
  .strict();
export type BuildBlocked = z.infer<typeof buildBlocked>;

/** The published Safe queue reports waiting entries. The deploy was not sent. */
export class DeployQueueBlocked extends ConflictException {
  constructor(readonly blocked: BuildBlocked) {
    super('Resolve the listed Safe nonce blockers before deploying.');
  }
}

/** Maps the SDK's shared nonce refusal to the bounded browser projection. */
export function safeNonceBlocked(error: unknown): BuildBlocked | null {
  if (!isSafeNonceBlocked(error) || error.status !== 409) return null;
  const d = error.details;
  return projectSafeBlockers(
    d.blocking_operations,
    d.blocking_transfers,
    d.unreserved_safe_nonces,
    d.blocking_truncated,
  );
}

/** Retains only the fields needed to identify the waiting work. */
export function projectSafeBlockers(
  operations: readonly {
    operation_id: string;
    customer_token_id: string | null;
    kind: string;
    safe_nonce: number;
  }[],
  transfers: readonly {
    transfer_id: string;
    vault_id: string;
    safe_nonce: number;
  }[],
  unreserved: readonly number[],
  truncated: boolean,
): BuildBlocked {
  const result = buildBlocked.safeParse({
    operations: operations.slice(0, 50).map((op) => ({
      operationId: op.operation_id,
      tokenId: op.customer_token_id,
      kind: op.kind,
      safeNonce: op.safe_nonce,
    })),
    transfers: transfers.slice(0, 50).map((transfer) => ({
      transferId: transfer.transfer_id,
      vaultId: transfer.vault_id,
      safeNonce: transfer.safe_nonce,
    })),
    unreservedSafeNonces: unreserved.slice(0, 50),
    truncated:
      truncated ||
      operations.length > 50 ||
      transfers.length > 50 ||
      unreserved.length > 50,
  });
  return result.success
    ? result.data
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
    hasErrorCode(error, 'tokenization_symbol_reserved') && error.status === 409
  );
}
