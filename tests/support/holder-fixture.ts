import { randomBytes, randomUUID } from 'node:crypto';
import { encodeFunctionData, parseAbi } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { XKOVAClient } from '@xkova/sdk';
import type { HolderTypedData } from '@starter/contracts';
import {
  HolderTransfers,
  type HolderStore,
  type HolderWork,
  type HolderFence,
} from '../../apps/api/src/holder/transfers.js';
import type { HolderSettings } from '../../apps/api/src/holder/config.js';

type Member = Parameters<HolderTransfers['prepare']>[0];
type Tokenization = XKOVAClient['tokenization'];
type TokenOperation = Awaited<ReturnType<Tokenization['getOperation']>>;
/** Explicit fixture boundary keeps generated SDK module paths out of exported declarations. */
export interface HolderFixture {
  service: HolderTransfers;
  settings: HolderSettings;
  tokenization: ConstructorParameters<typeof HolderTransfers>[1];
  works: HolderStore<HolderWork>;
  fences: HolderStore<HolderFence>;
  member: Member;
  input: { reference: string; recipient: string; amount: string };
  account: ReturnType<typeof privateKeyToAccount>;
  other: ReturnType<typeof privateKeyToAccount>;
  operations: Map<string, TokenOperation>;
  operationId: string;
  calls: { kind: string; key?: string; body?: unknown }[];
  pause: () => void;
  pauseOnChain: () => void;
  restrictRecipient: () => void;
  loseBuild: () => void;
  loseRelay: () => void;
  patch: (value: Record<string, unknown>) => void;
}

/** Synthetic fixture store only. Real PostgreSQL locking/encryption is tested separately; never used by runtime composition. */
export class HolderMemoryStore<T> implements HolderStore<T> {
  readonly values = new Map<string, T>();
  private locks = new Map<string, Promise<unknown>>();
  async get(key: string) {
    return structuredClone(this.values.get(key) ?? null);
  }
  async put(key: string, value: T) {
    if (this.values.has(key)) throw new Error('duplicate');
    this.values.set(key, structuredClone(value));
  }
  async replace(key: string, value: T) {
    if (!this.values.has(key)) throw new Error('missing');
    this.values.set(key, structuredClone(value));
  }
  async runExclusive<R>(key: string, work: () => Promise<R>) {
    const prior = this.locks.get(key) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(work);
    this.locks.set(key, next);
    try {
      return await next;
    } finally {
      if (this.locks.get(key) === next) this.locks.delete(key);
    }
  }
}
/** All addresses, proofs, balances and upstream responses here are generated synthetic data. */
export function holderFixture(stores?: {
  works: HolderStore<HolderWork>;
  fences: HolderStore<HolderFence>;
}): HolderFixture {
  const account = privateKeyToAccount(generatePrivateKey()),
    other = privateKeyToAccount(generatePrivateKey());
  const settings: HolderSettings = {
    starter: 'token-issuer-holder',
    origin: 'https://localhost:5646',
    tenantId: randomUUID(),
    workspaceId: randomUUID(),
    relayApiKey: 'xkv_test_synthetic-relay',
    tokenId: 'ctk_B1c2D3e4F5g6H7j8K9m0N1',
    chainId: randomUUID(),
    chainRef: 'eip155:43113',
    tokenAddress: `0x${'2'.repeat(40)}`,
    forwarderAddress: `0x${'3'.repeat(40)}`,
    forwarderName: 'Synthetic Forwarder',
    forwarderVersion: '1',
    databaseUrl: 'postgresql://synthetic.invalid/unused',
    encryptionKey: randomBytes(32),
    csrfSecret: randomBytes(32),
    apiUrl: 'https://sandbox-api.xkova.com',
    allowedApiOrigins: ['https://sandbox-api.xkova.com'],
    signingOrigin: 'https://sign.example.test',
    providers: [],
  };
  const wallet = {
    id: 'wal_fixture',
    tenant_id: settings.tenantId,
    account_holder_id: 'ah_A1b2C3d4E5f6G7h8J9k0L1',
    address: account.address,
    chain_id: settings.chainId,
    chain: {
      ref: '43113',
      kind: 'evm' as const,
      is_testnet: true,
      name: 'Synthetic Fuji',
      native_symbol: 'AVAX',
    },
    custody_model: 'non_custodial' as const,
    provider: 'thirdweb',
    state: 'active' as const,
    monitoring_status: 'ready' as const,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  const member = {
    session: {
      accountHolderId: wallet.account_holder_id,
      applicationExpiresAt: Date.now() + 3600_000,
    },
    binding: {
      settings: {
        applicationId: randomUUID(),
        providerNamespace: 'synthetic:auth0',
      },
    },
    resources: {
      self: {
        walletReadiness: async () => ({
          status: 'ready' as const,
          wallets: [wallet],
          chains: [
            {
              wallet_id: wallet.id,
              chain: wallet.chain,
              ready: true,
              monitoring_status: 'ready',
            },
          ],
        }),
        hostedTokenTransferStatus: async () => ({
          status: 'signed',
          hosted_action_id: randomUUID(),
        }),
        beginHostedTokenTransfer: async () => ({
          hosted_action_id: randomUUID(),
          launch_url: 'https://sign.example.test/holder-transfer',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
      },
    },
  } as unknown as Parameters<HolderTransfers['prepare']>[0];
  type Tokenization = XKOVAClient['tokenization'];
  const operations = new Map<
    string,
    Awaited<ReturnType<Tokenization['getOperation']>>
  >();
  const calls: { kind: string; key?: string; body?: unknown }[] = [];
  let buildLost = false,
    relayLost = false,
    paused = false,
    onChainPaused = false,
    recipientRestricted = false,
    operationPatch: Record<string, unknown> = {};
  const operationId = 'tkop_C1d2E3f4G5h6J7k8L9n0P1';
  const tokenization = {
    retrieve: async () => ({
      id: settings.tokenId,
      standard: 'erc20',
      symbol: 'SYN',
      name: 'Synthetic Holder Token',
      decimals: 6,
      status: paused ? 'paused' : 'active',
      chain_id: settings.chainId,
      chain: wallet.chain,
      token_proxy_address: settings.tokenAddress,
      access_registry_proxy_address: `0x${'4'.repeat(40)}`,
      access_control: 'allowlist',
      created_at: new Date().toISOString(),
    }),
    read: async (
      _id: string,
      input: { contract: string; function: string; args: string },
    ) => ({
      customer_token_id: settings.tokenId,
      contract: input.contract,
      address:
        input.contract === 'token'
          ? settings.tokenAddress
          : `0x${'4'.repeat(40)}`,
      function: input.function,
      result:
        input.function === 'paused'
          ? onChainPaused
          : input.function === 'hasAccess'
            ? !recipientRestricted ||
              JSON.parse(input.args)[0] !== other.address
            : '100000000',
    }),
    buildGaslessTransferRequest: async (
      _id: string,
      body: { from: string; to: string; amount: string },
      opts: { idempotencyKey: string },
    ) => {
      calls.push({ kind: 'build', key: opts.idempotencyKey, body });
      if (!operations.has(operationId)) {
        const data: HolderTypedData = {
          primaryType: 'ForwardRequest',
          domain: {
            name: settings.forwarderName,
            version: settings.forwarderVersion,
            chainId: 43113,
            verifyingContract: settings.forwarderAddress,
          },
          types: {
            ForwardRequest: [
              { name: 'from', type: 'address' },
              { name: 'to', type: 'address' },
              { name: 'value', type: 'uint256' },
              { name: 'gas', type: 'uint256' },
              { name: 'nonce', type: 'uint256' },
              { name: 'deadline', type: 'uint48' },
              { name: 'data', type: 'bytes' },
            ],
          },
          message: {
            from: body.from,
            to: settings.tokenAddress,
            value: '0',
            gas: '200000',
            nonce: '9007199254740993',
            deadline: String(Math.floor(Date.now() / 1000) + 600),
            data: encodeFunctionData({
              abi: parseAbi([
                'function transfer(address to, uint256 amount) returns (bool)',
              ]),
              functionName: 'transfer',
              args: [body.to as `0x${string}`, BigInt(body.amount)],
            }),
          },
        };
        operations.set(operationId, {
          id: operationId,
          customer_token_id: settings.tokenId,
          chain: wallet.chain,
          kind: 'gasless_relay',
          status: 'pending_sign',
          from: body.from,
          to: body.to,
          amount: body.amount,
          forward_request_typed_data: data,
          tx_hash: null,
        } as Awaited<ReturnType<Tokenization['getOperation']>>);
      }
      if (buildLost) {
        buildLost = false;
        throw new Error('synthetic lost build response');
      }
      return {
        operation_id: operationId,
        forward_request_typed_data:
          operations.get(operationId)!.forward_request_typed_data!,
        status: 'pending_sign',
      };
    },
    relayHostedTransfer: async (
      _id: string,
      body: unknown,
      opts: { idempotencyKey: string },
    ) => {
      calls.push({ kind: 'relay', key: opts.idempotencyKey, body });
      const operation = {
        ...operations.get(operationId)!,
        status: 'relayed' as const,
        forward_request_typed_data: null,
        tx_hash: `0x${'a'.repeat(64)}`,
      };
      operations.set(operationId, operation);
      if (relayLost) throw new Error('synthetic lost relay response');
      return operation;
    },
    getOperation: async (_id: string, op: string) => {
      calls.push({ kind: 'read' });
      return { ...operations.get(op)!, ...operationPatch };
    },
  } as unknown as ConstructorParameters<typeof HolderTransfers>[1];
  const works = stores?.works ?? new HolderMemoryStore<HolderWork>(),
    fences = stores?.fences ?? new HolderMemoryStore<HolderFence>();
  const service = new HolderTransfers(settings, tokenization, works, fences);
  const input = {
    reference: randomUUID(),
    recipient: other.address,
    amount: '1.234567',
  };
  return {
    service,
    settings,
    tokenization,
    works,
    fences,
    member,
    input,
    account,
    other,
    operations,
    operationId,
    calls,
    pause: () => {
      paused = true;
    },
    pauseOnChain: () => {
      onChainPaused = true;
    },
    restrictRecipient: () => {
      recipientRestricted = true;
    },
    loseBuild: () => {
      buildLost = true;
    },
    loseRelay: () => {
      relayLost = true;
    },
    patch: (value: Record<string, unknown>) => {
      operationPatch = value;
    },
  };
}
