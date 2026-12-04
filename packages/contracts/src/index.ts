import { z } from 'zod';
/** Synthetic identities only; this server-owned fixture mapping grants no live authority. */
export const actorProfiles = {
  admin: {
    label: 'Issuer Admin',
    role: 'admin',
    scope: 'issuer',
  },
  operator: {
    label: 'Token Operator',
    role: 'operator',
    scope: 'issuer',
  },
  owner1: {
    label: 'Owner One',
    role: 'signer',
    scope: 'issuer',
  },
  owner2: {
    label: 'Owner Two',
    role: 'signer',
    scope: 'issuer',
  },
  owner3: {
    label: 'Owner Three',
    role: 'signer',
    scope: 'issuer',
  },
  alice: {
    label: 'Alice',
    role: 'holder',
    scope: 'issuer',
  },
  bob: {
    label: 'Bob',
    role: 'holder',
    scope: 'issuer',
  },
  viewer: {
    label: 'Viewer',
    role: 'viewer',
    scope: 'issuer',
  },
  outsider: {
    label: 'Other issuer viewer',
    role: 'viewer',
    scope: 'other',
  },
} as const;
export const actorSchema = z.enum([
  'admin',
  'operator',
  'owner1',
  'owner2',
  'owner3',
  'alice',
  'bob',
  'viewer',
  'outsider',
]);
export type Actor = z.infer<typeof actorSchema>;
export const loginSchema = z.object({ actor: actorSchema }).strict();
export const amountSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,12})(\.\d{1,18})?$/);
export const scenarioSchema = z.enum(['confirmed', 'failed', 'unknown']);
export const sessionSchema = z.discriminatedUnion('signedIn', [
  z.object({ signedIn: z.literal(false) }),
  z.object({
    signedIn: z.literal(true),
    actor: actorSchema,
    displayName: z.string(),
    role: z.string(),
    csrf: z.string(),
    expiresAt: z.string(),
    mode: z.literal('preview'),
  }),
]);
export type Session = z.infer<typeof sessionSchema>;
export const errorSchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
});
export const okSchema = z.object({ ok: z.literal(true) });
export const intentSchema = z
  .object({ digest: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export const deploySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    symbol: z.string().regex(/^[A-Z]{2,8}$/),
    decimals: z.number().int().min(0).max(18),
    adminSafe: z.literal('issuer-admin-safe'),
    scenario: scenarioSchema,
  })
  .strict();
export const operationInputSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('mint'),
      recipient: z.enum(['alice', 'bob']),
      amount: amountSchema,
      scenario: scenarioSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('registry'),
      recipient: z.enum(['alice', 'bob']),
      allowed: z.boolean(),
      scenario: scenarioSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('pause'),
      paused: z.boolean(),
      scenario: scenarioSchema,
    })
    .strict(),
]);
export const transferSchema = z
  .object({
    recipient: z.enum(['alice', 'bob', 'charlie']),
    amount: amountSchema,
  })
  .strict();
export const tokenSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  symbol: z.string(),
  decimals: z.number(),
  status: z.enum(['pending_deploy', 'active', 'failed', 'unknown']),
  address: z.string().nullable(),
  safe: z.literal('preview:issuer-admin-safe'),
  network: z.literal('Preview network'),
  supply: z.string(),
  allowlist: z.array(z.enum(['alice', 'bob'])),
  paused: z.boolean(),
  nonce: z.number(),
  sourceVerification: z.literal('not_applicable_in_preview'),
  balances: z.record(z.string(), z.string()),
});
export type Token = z.infer<typeof tokenSchema>;
export const operationSchema = z.object({
  id: z.uuid(),
  tokenId: z.uuid(),
  kind: z.enum(['mint', 'registry', 'pause', 'transfer']),
  recipient: z.string().nullable(),
  amount: z.string().nullable(),
  allowed: z.boolean().nullable(),
  paused: z.boolean().nullable(),
  nonce: z.number(),
  digest: z.string(),
  expiresAt: z.number(),
  simulatedApprovals: z.array(actorSchema),
  state: z.enum([
    'awaiting_quorum',
    'ready',
    'pending',
    'confirmed',
    'failed',
    'unknown',
    'stale',
  ]),
  scenario: scenarioSchema,
});
export type Operation = z.infer<typeof operationSchema>;
export const snapshotSchema = z.object({
  actor: actorSchema,
  pending: z.boolean(),
  tokens: z.array(tokenSchema),
  operations: z.array(operationSchema),
  adminSafe: z.literal('preview:issuer-admin-safe'),
  owners: z.array(actorSchema),
  threshold: z.literal(2),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export * from './workforce.js';

export * from './ledger.js';

export * from './holder.js';

export * from './origins.js';

export * from './providers.js';
