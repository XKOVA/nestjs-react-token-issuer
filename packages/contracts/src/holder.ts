import { z } from 'zod';
import { exactHttpsOrigin, sandboxApiOrigin } from './origins.js';
import { providerIdSchema } from './providers.js';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const uint = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .max(78)
  .refine((value) => BigInt(value) < 1n << 256n);
const hex = z
  .string()
  .regex(/^0x(?:[0-9a-fA-F]{2})*$/)
  .max(131074);
/** Exact JSON-safe ForwardRequest returned by the public tokenization build API. */
export const holderTypedData = z
  .object({
    primaryType: z.literal('ForwardRequest'),
    domain: z
      .object({
        name: z.string().min(1).max(128),
        version: z.string().min(1).max(32),
        chainId: z.number().int().positive().safe(),
        verifyingContract: address,
      })
      .strict(),
    types: z
      .object({
        EIP712Domain: z
          .array(z.object({ name: z.string(), type: z.string() }).strict())
          .max(4)
          .optional(),
        ForwardRequest: z
          .array(z.object({ name: z.string(), type: z.string() }).strict())
          .length(7),
      })
      .strict(),
    message: z
      .object({
        from: address,
        to: address,
        value: uint,
        gas: uint,
        nonce: uint,
        deadline: uint,
        data: hex,
      })
      .strict(),
  })
  .strict();
export type HolderTypedData = z.infer<typeof holderTypedData>;
/** The holder supplies only recipient, decimal amount and durable retry reference; sender and token are server-bound. */
export const holderTransferInput = z
  .object({
    reference: z.uuid(),
    recipient: address,
    amount: z.string().regex(/^(0|[1-9][0-9]{0,18})(\.[0-9]{1,18})?$/),
  })
  .strict();
export type HolderTransferInput = z.infer<typeof holderTransferInput>;
export const holderSession = z.discriminatedUnion('signedIn', [
  z.object({ signedIn: z.literal(false) }).strict(),
  z
    .object({
      signedIn: z.literal(true),
      provider: providerIdSchema,
      accountHolderId: z.string().min(1).max(128),
      expiresAt: z.string().datetime(),
      csrf: z.string().min(20).max(512),
      authority: z.literal('member'),
    })
    .strict(),
]);
export type HolderSession = z.infer<typeof holderSession>;
export const holderTransfer = z
  .object({
    reference: z.uuid(),
    tokenId: z.string().min(1).max(128),
    tokenAddress: address,
    chainRef: z.literal('eip155:43113'),
    from: address,
    recipient: address,
    amount: z.string(),
    amountRaw: uint,
    symbol: z.string().max(32),
    phase: z.enum([
      'prepared',
      'building',
      'build_unknown',
      'ready',
      'relay_pending',
      'relay_unknown',
      'pending',
      'confirmed',
      'failed',
    ]),
    operationId: z.string().min(1).max(128).nullable(),
    digest: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/)
      .nullable(),
    typedData: holderTypedData.nullable(),
    transactionHash: z
      .string()
      .regex(/^0x[0-9a-fA-F]{64}$/)
      .nullable(),
    expiresAt: z.string().datetime(),
    outcome: z.enum(['unresolved', 'confirmed', 'failed']),
  })
  .strict();
export type HolderTransfer = z.infer<typeof holderTransfer>;
export const holderWorkspace = z
  .object({
    token: z
      .object({
        id: z.string().min(1).max(128),
        name: z.string().max(128),
        symbol: z.string().max(32),
        decimals: z.number().int().min(0).max(18),
        address,
        chainRef: z.literal('eip155:43113'),
        status: z.string().max(64),
        accessControl: z.enum(['allowlist', 'denylist']).nullable(),
      })
      .strict(),
    wallet: z
      .object({
        id: z.string().min(1).max(128),
        address,
        balanceRaw: uint,
        balance: z.string(),
      })
      .strict()
      .nullable(),
    walletStatus: z.enum(['not_registered', 'provisioning', 'ready']),
    currentTransfer: holderTransfer.nullable(),
  })
  .strict();
export type HolderWorkspace = z.infer<typeof holderWorkspace>;
export const holderHostedLaunch = z
  .object({
    hosted_action_id: z.uuid(),
    launch_url: z.url(),
    expires_at: z.iso.datetime(),
  })
  .strict();
export const holderHostedStatus = z
  .object({
    hosted_action_id: z.uuid().nullable(),
    status: z.enum([
      'unstarted',
      'ready',
      'review',
      'signed',
      'cancelled',
      'completed',
      'expired',
    ]),
  })
  .strict();
export const holderRuntime = z
  .object({
    mode: z.literal('sandbox'),
    identity: z.literal('holder'),
    starter: z.literal('token-issuer'),
    /** Server-validated XKOVA API origin (built-in sandbox or an explicitly allowed installation). */
    apiOrigin: sandboxApiOrigin,
    /** Server-validated origin of the XKOVA-hosted signing page; launch URLs must match it exactly. */
    signingOrigin: exactHttpsOrigin,
    tenantId: z.uuid(),
    workspaceId: z.uuid(),
    providers: z.array(providerIdSchema).min(1).max(3),
    chainRef: z.literal('eip155:43113'),
    liveQualification: z.literal('unverified'),
  })
  .strict();
