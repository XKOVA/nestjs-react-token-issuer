import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { ArgumentsHost } from '@nestjs/common';
import { XKOVAApiError } from '@xkova/sdk';
import {
  XKOVAMemberBffClient,
  type StoredXKOVAMemberSession,
} from '@xkova/sdk/member-bff';
import type { StoredXKOVAWorkforceSession } from '@xkova/sdk/workforce-bff';
import type { Pool } from 'pg';
import { workforceProduct } from '../../apps/api/src/sandbox/product.js';
import {
  RegistryWireRequired,
  registryWire,
  safeNonceBlocked,
} from '../../apps/api/src/sandbox/registry-wire.js';
import { WorkforceErrors } from '../../apps/api/src/sandbox/errors.js';
import { HelperStore } from '../../apps/api/src/persistence/helper-store.js';
import { RecordCipher } from '../../apps/api/src/persistence/cipher.js';
import {
  WorkforceRequestError,
  workforceRequest,
} from '../../apps/web/src/sandbox/client.js';

// Controlled source tests with synthetic doubles. No provider, chain, database or real actor.
const REGISTRY = '0x2222222222222222222222222222222222222222';
const TOKEN = 'ctk_0000000000000000000001';
const chain = { ref: '43113', kind: 'evm', is_testnet: true };
const token = (extra: Record<string, unknown> = {}) => ({
  id: TOKEN,
  chain,
  access_control: 'allowlist' as const,
  access_registry_proxy_address: REGISTRY,
  access_registry_wire_waiting_on: null,
  ...extra,
});
const wireOp = (status: string) => ({
  id: 'tkop_0000000000000000000009',
  customer_token_id: TOKEN,
  kind: 'set_policy' as const,
  status,
  access_registry_proxy_address: REGISTRY,
  to: null,
  amount: null,
  threshold: 2,
  signatures: [],
  threshold_met: false,
  safe_tx_hash: null,
  tx_hash: null,
});
const blocker = {
  operation_id: 'tkop_0000000000000000000003',
  customer_token_id: 'ctk_0000000000000000000002',
  kind: 'mint',
  transfer_id: null,
  vault_id: null,
  safe_nonce: 7,
};

function issuer(retrieved: unknown, operations: unknown[]) {
  const mint = vi.fn(async () => ({
    operation_id: 'tkop_0000000000000000000010',
    status: 'pending_sign',
  }));
  const bound = {
    session: {
      material: {
        session: { resource_grants: { customer_token_ids: [TOKEN] } },
      },
    },
    resources: {
      tokenization: {
        retrieve: async () => retrieved,
        listOperations: async () => ({ data: operations }),
        mint,
      },
    },
  };
  const product = workforceProduct({
    starter: 'token-issuer',
    provider: { allowedChainRefs: ['43113'] },
  } as never);
  return { product, bound: bound as never, mint };
}
const mintCommand = {
  kind: 'mint' as const,
  tokenId: TOKEN,
  to: '0x1111111111111111111111111111111111111111',
  amount: '1',
};

describe('access-registry attachment (set_policy) before mint', () => {
  it('derives each attachment state from the token read and its operations', () => {
    const base = token();
    expect(
      registryWire(
        token({ access_control: null, access_registry_proxy_address: null }),
        [],
      ),
    ).toMatchObject({ state: 'not_configured', mintAvailable: true });
    expect(registryWire(base, [])).toMatchObject({
      state: 'pending_build',
      mintAvailable: false,
    });
    expect(
      registryWire(token({ access_registry_wire_waiting_on: blocker }), []),
    ).toMatchObject({
      state: 'waiting',
      mintAvailable: false,
      waitingOn: {
        operationId: 'tkop_0000000000000000000003',
        kind: 'mint',
        safeNonce: 7,
        transferId: null,
      },
    });
    expect(registryWire(base, [wireOp('pending_sign')])).toMatchObject({
      state: 'awaiting_signature',
      operationId: 'tkop_0000000000000000000009',
      mintAvailable: false,
    });
    for (const status of ['submission_pending', 'relayed', 'future_state'])
      expect(registryWire(base, [wireOp(status)]).state).toBe('executing');
    for (const status of ['failed', 'reverted'])
      expect(registryWire(base, [wireOp(status)])).toMatchObject({
        state: 'unattached',
        mintAvailable: false,
      });
    expect(registryWire(base, [wireOp('confirmed')])).toMatchObject({
      state: 'attached',
      mintAvailable: true,
    });
    // An attachment for another registry address is not this registry's attachment.
    expect(
      registryWire(base, [
        {
          ...wireOp('confirmed'),
          access_registry_proxy_address:
            '0x3333333333333333333333333333333333333333',
        },
      ]).state,
    ).toBe('pending_build');
  });

  it('does not offer mint in the workspace while the set_policy follow-up is unsigned', async () => {
    const { product, bound } = issuer(token(), [wireOp('pending_sign')]);
    const snapshot = await product.snapshot(bound);
    expect(snapshot.kind).toBe('issuer');
    const projected = (snapshot as { tokens: Array<Record<string, unknown>> })
      .tokens[0]!;
    expect(projected.mintAvailable).toBe(false);
    expect(projected.registry).toMatchObject({
      state: 'awaiting_signature',
      operationId: 'tkop_0000000000000000000009',
    });
    expect(String((projected.registry as { message: string }).message)).toMatch(
      /Attach Access Registry/,
    );
  });

  it('never attempts a mint before the attachment is confirmed, then mints with the saved key', async () => {
    for (const [retrieved, operations] of [
      [token(), [wireOp('pending_sign')]],
      [token(), [wireOp('relayed')]],
      [token(), []],
      [token({ access_registry_wire_waiting_on: blocker }), []],
      [token(), [wireOp('failed')]],
    ] as const) {
      const { product, bound, mint } = issuer(retrieved, [...operations]);
      const beforeMutation = vi.fn();
      await expect(
        product.execute(bound, mintCommand, 'saved-key', beforeMutation),
      ).rejects.toBeInstanceOf(RegistryWireRequired);
      expect(beforeMutation).not.toHaveBeenCalled();
      expect(mint).not.toHaveBeenCalled();
    }
    const { product, bound, mint } = issuer(token(), [wireOp('confirmed')]);
    const beforeMutation = vi.fn();
    await expect(
      product.execute(bound, mintCommand, 'saved-key', beforeMutation),
    ).resolves.toMatchObject({ state: 'pending_sign' });
    expect(beforeMutation).toHaveBeenCalledTimes(1);
    expect(mint).toHaveBeenCalledWith(
      TOKEN,
      { to: mintCommand.to, amount: '1' },
      { idempotencyKey: 'saved-key' },
    );
  });
});

const refusal = (details: Record<string, unknown>) =>
  new XKOVAApiError({
    code: 'tokenization_safe_nonce_blocked',
    status: 409,
    message: 'private upstream text',
    correlationId: 'corr-1',
    details,
  });
async function filter(error: unknown) {
  const result: {
    status?: number;
    body?: Record<string, unknown>;
    headers: Record<string, string>;
  } = { headers: {} };
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({
        getHeader: () => 'req-1',
        setHeader: (name: string, value: string) => {
          result.headers[name] = value;
        },
        status(code: number) {
          result.status = code;
          return this;
        },
        json(body: Record<string, unknown>) {
          result.body = body;
          return this;
        },
      }),
      getRequest: () => ({
        method: 'POST',
        baseUrl: '',
        path: '/api/workforce/work/x/perform',
        route: { path: '/api/workforce/work/:ref/perform' },
        headers: {},
        socket: { destroyed: false },
      }),
    }),
  } as unknown as ArgumentsHost;
  await new WorkforceErrors(() => {}).catch(error, host);
  return result;
}

describe('tokenization_safe_nonce_blocked and tokenization_symbol_reserved', () => {
  it('maps the refusal to the blocked state naming the blocker and unreserved nonces', async () => {
    const error = refusal({
      on_chain_safe_nonce: 5,
      blocking_operations: [
        {
          operation_id: 'tkop_0000000000000000000009',
          customer_token_id: TOKEN,
          kind: 'set_policy',
          safe_nonce: 5,
        },
      ],
      blocking_transfers: [
        {
          transfer_id: 'trf_0000000000000000000001',
          vault_id: 'vlt_0000000000000000000001',
          safe_nonce: '6',
        },
      ],
      unreserved_safe_nonces: [8],
      blocking_truncated: false,
      cancel_route:
        'POST /v1/tokenization/tokens/{id}/operations/{opId}/cancel',
    });
    const blocked = {
      operations: [
        {
          operationId: 'tkop_0000000000000000000009',
          tokenId: TOKEN,
          kind: 'set_policy',
          safeNonce: 5,
        },
      ],
      transfers: [
        {
          transferId: 'trf_0000000000000000000001',
          vaultId: 'vlt_0000000000000000000001',
          safeNonce: 6,
        },
      ],
      unreservedSafeNonces: [8],
      truncated: false,
    };
    expect(safeNonceBlocked(error)).toEqual(blocked);
    const result = await filter(error);
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: 'TOKEN_BUILD_BLOCKED', blocked });
    expect(String(result.body!.message)).toMatch(/Nothing was reserved/);
    expect(JSON.stringify(result.body)).not.toContain('private upstream');
    expect(JSON.stringify(result.body)).not.toContain('cancel_route');
    expect(result.headers['Retry-After']).toBeUndefined();
    // Other errors are not the blocked state; malformed details still read as blocked, never generic.
    expect(safeNonceBlocked(new Error('x'))).toBeNull();
    expect(
      safeNonceBlocked(
        new XKOVAApiError({
          code: 'idempotency_conflict',
          status: 409,
          message: 'x',
          correlationId: 'c',
        }),
      ),
    ).toBeNull();
    expect(
      safeNonceBlocked(
        refusal({
          blocking_operations: [{ operation_id: '<b>', safe_nonce: 1 }],
        }),
      ),
    ).toEqual({
      operations: [],
      transfers: [],
      unreservedSafeNonces: [],
      truncated: true,
    });
  });

  it('carries the blocked details to the browser without retrying', async () => {
    const body = {
      code: 'TOKEN_BUILD_BLOCKED',
      message: 'server',
      blocked: {
        operations: [
          {
            operationId: 'tkop_0000000000000000000009',
            tokenId: TOKEN,
            kind: 'set_policy',
            safeNonce: 5,
          },
        ],
        transfers: [],
        unreservedSafeNonces: [],
        truncated: false,
      },
    };
    const fetchImpl = vi.fn(async () => Response.json(body, { status: 409 }));
    const error = await workforceRequest('/api/workforce/work/x/perform', {
      body: {},
      csrf: 'c'.repeat(32),
      fetchImpl: fetchImpl as never,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WorkforceRequestError);
    expect((error as WorkforceRequestError).code).toBe('TOKEN_BUILD_BLOCKED');
    expect((error as WorkforceRequestError).blocked).toEqual(body.blocked);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('explains a reserved symbol on deploy', async () => {
    const result = await filter(
      new XKOVAApiError({
        code: 'tokenization_symbol_reserved',
        status: 409,
        message: 'private',
        correlationId: 'c',
        details: { symbol: 'USDC', chain_id: 'x' },
      }),
    );
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({ code: 'TOKEN_SYMBOL_RESERVED' });
    expect(String(result.body!.message)).toMatch(/different symbol/);
  });
});

describe('treasury draft idempotency (shared product path)', () => {
  it('reuses the persisted work key on a retry after an unknown outcome', async () => {
    const keys: Array<string | undefined> = [];
    let calls = 0;
    const wallet = {
      id: 'vlt_0000000000000000000001',
      tenant_id: '11111111-1111-4111-8111-111111111111',
      chain,
      chain_id: 'chain-1',
    };
    const bound = {
      session: {
        material: {
          session: { resource_grants: { treasury_wallet_ids: [wallet.id] } },
        },
      },
      resources: {
        treasury: {
          getWallet: async () => wallet,
          listAssets: async () => ({
            data: [{ id: 'ast_1', chain_id: 'chain-1', is_stable: true }],
          }),
          listTransfers: async () => ({ data: [], has_more: false }),
          draftTransfer: async (
            _w: string,
            _b: unknown,
            opts: { idempotencyKey?: string },
          ) => {
            keys.push(opts.idempotencyKey);
            if (++calls === 1)
              throw new XKOVAApiError({
                code: 'bad_gateway',
                status: 502,
                message: 'lost',
                correlationId: 'c',
              });
            return { id: 'trf_0000000000000000000001', state: 'drafted' };
          },
        },
      },
    };
    const product = workforceProduct({
      starter: 'treasury',
      provider: {
        allowedChainRefs: ['43113'],
        tenantId: wallet.tenant_id,
      },
    } as never);
    const command = {
      kind: 'draft-transfer' as const,
      walletId: wallet.id,
      to: '0x1111111111111111111111111111111111111111',
      assetId: 'ast_1',
      amount: '5',
      memo: '',
    };
    const savedKey = randomUUID(); // The work reference, persisted before the first call.
    await expect(
      product.execute(bound as never, command, savedKey, async () => {}),
    ).rejects.toBeInstanceOf(XKOVAApiError);
    await expect(
      product.execute(bound as never, command, savedKey, async () => {}),
    ).resolves.toMatchObject({ resourceId: 'trf_0000000000000000000001' });
    expect(keys).toEqual([savedKey, savedKey]);
  });
});

/** Minimal in-memory stand-in for the helper_records statements HelperStore issues. */
function memoryPool() {
  const rows = new Map<string, { envelope: unknown; expires: Date }>();
  const query = async (sql: string, params: unknown[] = []) => {
    const key = `${params[0]}\0${params[1]}`;
    if (sql.startsWith('INSERT')) {
      rows.set(key, { envelope: params[2], expires: params[3] as Date });
      return { rowCount: 1, rows: [] };
    }
    if (sql.startsWith('SELECT envelope')) {
      const row = rows.get(key);
      return row && row.expires.getTime() > Date.now()
        ? { rowCount: 1, rows: [{ envelope: row.envelope }] }
        : { rowCount: 0, rows: [] };
    }
    if (sql.startsWith('UPDATE')) {
      if (!rows.has(key)) return { rowCount: 0, rows: [] };
      rows.set(key, { envelope: params[2], expires: params[3] as Date });
      return { rowCount: 1, rows: [] };
    }
    if (sql.startsWith('DELETE')) {
      rows.delete(key);
      return { rowCount: 1, rows: [] };
    }
    return { rowCount: 0, rows: [] };
  };
  return {
    query,
    connect: async () => ({ query, release: () => {} }),
  } as unknown as Pool;
}
const cipher = () =>
  new RecordCipher('current', new Map([['current', randomBytes(32)]]));

const REF = randomBytes(32).toString('base64url');
describe('refresh ceiling persistence (C2)', () => {
  it('persists the SDK refresh ceiling for a member session and stops refreshing', async () => {
    const store = new HelperStore<
      StoredXKOVAMemberSession<{ provider: 'auth0' }>
    >(memoryPool(), 'holder:sessions', cipher());
    const sessionId = randomUUID();
    const expiresAt = Date.now() + 30_000;
    const accountHolderId = 'ah_1';
    let refreshes = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/member-auth/refresh')) {
        refreshes++;
        // The provider-bound expiry cannot move: report the same remaining time.
        return Response.json({
          session_id: sessionId,
          refresh_token: 'r'.repeat(40),
          expires_in: Math.floor((expiresAt - Date.now()) / 1000),
          member: {
            account_holder_id: accountHolderId,
            provider_subject: 'ps',
          },
        });
      }
      if (path.endsWith('/member-auth/session'))
        return Response.json({
          session_id: sessionId,
          account_holder_id: accountHolderId,
          provider_subject: 'ps',
          expires_at: new Date(expiresAt).toISOString(),
        });
      throw new Error(`unexpected ${path}`);
    });
    const client = new XKOVAMemberBffClient({
      baseUrl: 'https://sandbox-api.xkova.com',
      apiKey: 'xkv_test_synthetic',
      publishableKey: `xkova_pk_sandbox_${'a'.repeat(22)}`,
      fetchImpl: fetchImpl as never,
    });
    await store.put(REF, {
      sessionId,
      refreshToken: 'q'.repeat(40),
      accountHolderId,
      providerSubject: 'ps',
      expiresAt,
      applicationExpiresAt: Date.now() + 3_600_000,
      applicationData: { provider: 'auth0' },
    } as StoredXKOVAMemberSession<{ provider: 'auth0' }>);
    const first = await client.resolveSession({
      reference: REF,
      sessionStore: store,
      exclusiveValidation: false,
    });
    expect(first).not.toBeNull();
    expect(refreshes).toBe(1);
    const stored = await store.get(REF);
    expect(stored?.refreshCeilingExpiresAt).toBeTypeOf('number');
    await client.resolveSession({
      reference: REF,
      sessionStore: store,
      exclusiveValidation: false,
    });
    expect(refreshes).toBe(1);
  });

  it('round-trips refreshCeilingExpiresAt on a workforce session record', async () => {
    const store = new HelperStore<StoredXKOVAWorkforceSession<unknown>>(
      memoryPool(),
      'workforce:sessions',
      cipher(),
    );
    const ceiling = Date.now() + 60_000;
    const record = {
      applicationExpiresAt: Date.now() + 3_600_000,
      refreshCeilingExpiresAt: ceiling,
    } as unknown as StoredXKOVAWorkforceSession<unknown>;
    await store.put(REF, record);
    expect((await store.get(REF))?.refreshCeilingExpiresAt).toBe(ceiling);
  });
});
