import { z } from 'zod';
import { ConflictException } from '@nestjs/common';
import { hashTypedData } from 'viem';
import { isHeldApproval, isTerminal } from '@xkova/sdk';
import type { components } from '@xkova/sdk/types';
import { walletTypedData, type WalletTypedData } from '@starter/contracts';
import type { createWorkforceAuth } from '../auth/workforce.js';
import type { WorkforceRuntimeSettings } from './config.js';
import {
  RegistryWireRequired,
  registryWire,
  registryWireMessage,
} from './registry-wire.js';

type Auth = Awaited<ReturnType<typeof createWorkforceAuth>>;
export type BoundWorkforce = Parameters<
  Parameters<Auth['withResources']>[2]
>[0];
type SafeData = components['schemas']['SafeEip712TypedData'];
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const positive = z
  .string()
  .regex(/^[1-9][0-9]*$/)
  .max(78)
  .refine((v) => BigInt(v) < 1n << 256n);
/** Only the application's supported commands cross its HTTP boundary, never arbitrary SDK methods. */
export const productCommand = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('draft-transfer'),
      walletId: id,
      to: address,
      assetId: id,
      amount: positive,
      memo: z.string().max(200).default(''),
    })
    .strict(),
  z.object({ kind: z.literal('execute-transfer'), transferId: id }).strict(),
  z
    .object({
      kind: z.literal('mint'),
      tokenId: id,
      to: address,
      amount: positive,
    })
    .strict(),
  z
    .object({
      kind: z.enum(['allow', 'remove']),
      tokenId: id,
      addresses: z.array(address).min(1).max(20),
    })
    .strict(),
  z.object({ kind: z.enum(['pause', 'unpause']), tokenId: id }).strict(),
  z
    .object({
      kind: z.literal('cancel-operation'),
      tokenId: id,
      operationId: id,
    })
    .strict(),
]);
export type ProductCommand = z.infer<typeof productCommand>;
export type SignatureTarget = { resourceId: string; tokenId?: string };

function fail(message: string): never {
  throw new ConflictException(message);
}

/** Reads the authoritative Safe from the token; missing deployment metadata blocks Safe operations. */
function tokenAdminSafe(token: components['schemas']['CustomerToken']) {
  const safe = address.safeParse(token.admin_safe_address);
  if (!safe.success)
    fail('XKOVA has not reported an admin Safe for this token');
  return safe.data;
}

function granted(values: readonly string[], value: string) {
  if (!values.includes(value))
    fail('The resource is not granted to this staff application');
}
function chain(
  settings: WorkforceRuntimeSettings,
  descriptor: components['schemas']['ChainDescriptor'],
) {
  if (
    descriptor.kind !== 'evm' ||
    !descriptor.is_testnet ||
    !settings.provider.allowedChainRefs.includes(descriptor.ref)
  )
    fail('The resource is outside this configured sandbox chain');
  const match = /^([1-9][0-9]*)$/.exec(descriptor.ref);
  const number = Number(match?.[1]);
  if (!Number.isSafeInteger(number))
    fail('The numeric EVM chain reference is invalid');
  return number;
}
/** Canonical SafeTx decoding used for local hash/recovery, without rebuilding the upstream transaction. */
export function decodeSafeData(value: unknown) {
  const data = walletTypedData.parse(value);
  const fields = [
    ['to', 'address'],
    ['value', 'uint256'],
    ['data', 'bytes'],
    ['operation', 'uint8'],
    ['safeTxGas', 'uint256'],
    ['baseGas', 'uint256'],
    ['gasPrice', 'uint256'],
    ['gasToken', 'address'],
    ['refundReceiver', 'address'],
    ['nonce', 'uint256'],
  ];
  if (
    data.primaryType !== 'SafeTx' ||
    !data.domain.chainId ||
    JSON.stringify(data.types.SafeTx?.map((v) => [v.name, v.type])) !==
      JSON.stringify(fields) ||
    Object.keys(data.message).length !== fields.length
  )
    fail('Unsupported Safe typed-data schema');
  const message = Object.fromEntries(
    fields.map(([name, type]) => {
      const value = data.message[name!];
      if (type === 'uint256' || type === 'uint8') {
        if (
          (typeof value !== 'string' &&
            !(typeof value === 'number' && Number.isSafeInteger(value))) ||
          !/^(0|[1-9][0-9]*)$/.test(String(value))
        )
          fail('Safe integers must be exact unsigned decimal values');
        const number = BigInt(String(value));
        if (number >= 1n << BigInt(type === 'uint8' ? 8 : 256))
          fail('Safe integer overflow');
        return [name, number];
      }
      if (type === 'address') return [name, address.parse(value)];
      if (
        typeof value !== 'string' ||
        !/^0x(?:[0-9a-fA-F]{2})*$/.test(value) ||
        value.length > 131074
      )
        fail('Invalid Safe calldata');
      return [name, value];
    }),
  );
  return {
    ...data,
    domain: {
      ...data.domain,
      verifyingContract: data.domain.verifyingContract as `0x${string}`,
    },
    message,
  };
}

/** Narrow public product reads/writes using only the current resolved workforce resources. */
export function workforceProduct(
  settings: WorkforceRuntimeSettings,
  adminBinding?: (
    tokenId: string,
  ) => Promise<{ chainId: string; address: string } | null>,
) {
  const treasury = settings.starter === 'treasury';
  async function vault(bound: BoundWorkforce, walletId: string) {
    granted(
      bound.session.material.session.resource_grants.treasury_wallet_ids,
      walletId,
    );
    const value = await bound.resources.treasury.getWallet(walletId);
    if (value.id !== walletId || value.tenant_id !== settings.provider.tenantId)
      fail('Vault identity changed');
    chain(settings, value.chain);
    return value;
  }
  async function token(bound: BoundWorkforce, tokenId: string) {
    granted(
      bound.session.material.session.resource_grants.customer_token_ids,
      tokenId,
    );
    const value = await bound.resources.tokenization.retrieve(tokenId);
    if (value.id !== tokenId) fail('Token identity changed');
    chain(settings, value.chain);
    return value;
  }
  async function transfer(bound: BoundWorkforce, transferId: string) {
    const value = await bound.resources.treasury.getTransfer(transferId);
    if (value.id !== transferId) fail('Proposal identity changed');
    const wallet = await vault(bound, value.treasury_wallet_id);
    if (value.chain.ref !== wallet.chain.ref) fail('Proposal chain changed');
    return { value, wallet };
  }
  return {
    /** Stable resource fence key, resolved through current ownership before any financial call. */
    async fence(bound: BoundWorkforce, command: ProductCommand) {
      if (
        treasury !==
        ['draft-transfer', 'execute-transfer'].includes(command.kind)
      )
        fail('This command is outside the starter product scope');
      if (command.kind === 'draft-transfer') {
        await vault(bound, command.walletId);
        return `vault:${command.walletId}`;
      }
      if (command.kind === 'execute-transfer') {
        const result = await transfer(bound, command.transferId);
        return `vault:${result.wallet.id}`;
      }
      await token(bound, command.tokenId);
      return `token:${command.tokenId}`;
    },
    /** A bounded grant-scoped workspace, with confirmed state taken directly from the API. */
    async snapshot(bound: BoundWorkforce) {
      const grants = bound.session.material.session.resource_grants;
      if (treasury) {
        const wallets = await Promise.all(
          grants.treasury_wallet_ids.slice(0, 20).map(async (walletId) => {
            const wallet = await vault(bound, walletId);
            const [balances, proposals, assets] = await Promise.all([
              bound.resources.treasury.walletBalance(walletId),
              bound.resources.treasury.listTransfers(walletId, { limit: 20 }),
              bound.resources.treasury.listAssets({
                chain_id: wallet.chain_id,
              }),
            ]);
            if (
              balances.treasury_wallet_id !== wallet.id ||
              proposals.data.some((p) => p.treasury_wallet_id !== wallet.id)
            )
              fail('Vault read ownership changed');
            return {
              id: wallet.id,
              name: wallet.name,
              address: wallet.address,
              state: wallet.state,
              chainRef: wallet.chain.ref,
              threshold: wallet.threshold,
              balances: balances.balances.map((b) => ({
                assetId: b.asset_id,
                symbol: b.symbol,
                decimals: b.decimals,
                raw: b.raw,
                formatted: b.formatted,
                available: b.available,
              })),
              assets: (assets.data ?? [])
                .filter((a) => a.chain_id === wallet.chain_id && a.is_stable)
                .map((a) => ({
                  id: a.id,
                  symbol: a.symbol,
                  decimals: a.decimals,
                })),
              proposals: proposals.data.map((p) => {
                const v = p;
                return {
                  id: v.id,
                  kind: v.kind,
                  to: v.to_address,
                  amount: v.amount,
                  state: v.state,
                  threshold: v.threshold,
                  signatures: v.signatures.length,
                  thresholdMet: v.threshold_met,
                  nonce: v.safe_nonce,
                  digest: v.safe_tx_hash,
                  confirmedAt: v.confirmed_at,
                  transactionHash: v.execute_tx_hash,
                };
              }),
            };
          }),
        );
        return {
          kind: 'treasury' as const,
          wallets,
          hasMore: grants.treasury_wallet_ids.length > 20,
        };
      }
      const tokens = await Promise.all(
        grants.customer_token_ids.slice(0, 20).map(async (tokenId) => {
          const current = await token(bound, tokenId);
          const operations =
            await bound.resources.tokenization.listOperations(tokenId);
          if (operations.data.some((op) => op.customer_token_id !== tokenId))
            fail('Operation ownership changed');
          const wire = registryWire(current, operations.data);
          return {
            id: current.id,
            name: current.name,
            symbol: current.symbol,
            decimals: current.decimals,
            status: current.status,
            address: current.token_proxy_address,
            chainRef: current.chain.ref,
            registry: {
              accessControl: current.access_control,
              address: current.access_registry_proxy_address,
              state: wire.state,
              operationId: wire.operationId,
              waitingOn: wire.waitingOn,
              message: registryWireMessage(wire.state),
            },
            mintAvailable: wire.mintAvailable,
            operations: operations.data.slice(0, 20).map((op) => ({
              id: op.id,
              kind: op.kind,
              status: op.status,
              to: op.to,
              amount: op.amount,
              threshold: op.threshold,
              signatures: op.signatures.length,
              thresholdMet: op.threshold_met,
              digest: op.safe_tx_hash,
              transactionHash: op.tx_hash,
            })),
          };
        }),
      );
      return {
        kind: 'issuer' as const,
        tokens,
        hasMore: grants.customer_token_ids.length > 20,
      };
    },
    /** Freezes an authoritative Safe proposal and checks its typed-data hash, chain and current staff wallet. */
    async review(bound: BoundWorkforce, target: SignatureTarget) {
      const wallets = await bound.resources.wallets.list();
      const active = (wallets.data ?? []).filter(
        (w) => w.state === 'active' && w.provider_resolution === 'resolved',
      );
      if (
        active.length !== 1 ||
        active[0]!.staff_id !== bound.session.material.session.staff_id ||
        !active[0]!.address
      )
        fail('Complete canonical staff wallet enrollment before signing');
      let typed: SafeData | null | undefined,
        digest: string | null,
        nonce: string,
        chainId: number;
      if (treasury) {
        if (target.tokenId) fail('A token cannot select a treasury proposal');
        const { value, wallet } = await transfer(bound, target.resourceId);
        if (
          !['drafted', 'partially_signed', 'ready_to_execute'].includes(
            value.state,
          )
        )
          fail('This proposal is not available for signing');
        if (
          value.signing_context?.signers_signed.includes(
            bound.session.material.session.staff_id,
          ) ||
          !value.signing_context?.signers_pending.includes(
            bound.session.material.session.staff_id,
          )
        )
          fail(
            'This staff member is not a pending independent owner for this proposal',
          );
        typed = value.signing_context?.eip712_typed_data;
        digest = value.safe_tx_hash;
        nonce = value.safe_nonce;
        chainId = chain(settings, wallet.chain);
        if (
          !typed ||
          typed.domain.verifyingContract.toLowerCase() !==
            wallet.address.toLowerCase()
        )
          fail('The proposal Safe changed');
      } else {
        if (!target.tokenId) fail('Select the operation token');
        const current = await token(bound, target.tokenId);
        const operation = await bound.resources.tokenization.getOperation(
          current.id,
          target.resourceId,
        );
        if (
          operation.id !== target.resourceId ||
          operation.customer_token_id !== current.id ||
          operation.chain.ref !== current.chain.ref ||
          operation.status !== 'pending_sign'
        )
          fail('This operation is not available for signing');
        if (
          operation.signatures.some(
            (s) => s.signer.toLowerCase() === active[0]!.address!.toLowerCase(),
          )
        )
          fail('This owner already signed the operation');
        typed = operation.typed_data;
        digest = operation.safe_tx_hash;
        nonce = typed?.message.nonce ?? '';
        chainId = chain(settings, current.chain);
        const adminSafe = tokenAdminSafe(current);
        const binding = await adminBinding?.(current.id);
        if (
          binding &&
          (binding.chainId !== current.chain_id ||
            binding.address.toLowerCase() !== adminSafe.toLowerCase())
        )
          fail('The recorded token deployment authority changed');
        if (
          typed?.domain.verifyingContract.toLowerCase() !==
          adminSafe.toLowerCase()
        )
          fail(
            'The operation signing domain does not match the token admin Safe',
          );
      }
      if (
        !typed ||
        !digest ||
        typed.domain.chainId !== chainId ||
        String(typed.message.nonce) !== nonce
      )
        fail('Signing intent changed');
      const parsed = walletTypedData.parse(typed);
      if (
        hashTypedData(decodeSafeData(parsed)).toLowerCase() !==
        digest.toLowerCase()
      )
        fail('Safe typed-data digest does not match the proposal');
      return {
        resourceId: target.resourceId,
        resourceType: treasury
          ? ('treasury_transfer' as const)
          : ('tokenization_operation' as const),
        tokenId: target.tokenId,
        typedData: parsed as WalletTypedData,
        digest,
        nonce,
        walletAddress: address.parse(active[0]!.address),
      };
    },
    /** Replays only the same frozen request with its existing idempotency identity and confidential grant. */
    async execute(
      bound: BoundWorkforce,
      command: ProductCommand,
      key: string,
      beforeMutation: () => Promise<void>,
    ) {
      const opts = { idempotencyKey: key };
      let result: unknown;
      if (command.kind === 'draft-transfer') {
        if (!treasury) fail('Treasury commands are unavailable in this app');
        const wallet = await vault(bound, command.walletId);
        const assets = await bound.resources.treasury.listAssets({
          chain_id: wallet.chain_id,
        });
        if (
          !(assets.data ?? []).some(
            (a) =>
              a.id === command.assetId &&
              a.chain_id === wallet.chain_id &&
              a.is_stable,
          )
        )
          fail('Choose an eligible stable asset from this vault');
        const existing = await bound.resources.treasury.listTransfers(
          wallet.id,
          { limit: 100 },
        );
        if (
          existing.has_more ||
          existing.data.some(
            (proposal) =>
              !isTerminal(
                'TreasuryTransferState',
                z.object({ state: z.string() }).parse(proposal).state,
              ),
          )
        )
          fail(
            'Complete or reconcile the existing vault operation before preparing another',
          );
        await beforeMutation();
        result = await bound.resources.treasury.draftTransfer(
          wallet.id,
          {
            to: command.to,
            asset_id: command.assetId,
            amount: command.amount,
            memo: command.memo,
          },
          opts,
        );
      } else if (command.kind === 'execute-transfer') {
        if (!treasury) fail('Treasury commands are unavailable in this app');
        const { value } = await transfer(bound, command.transferId);
        if (!value.threshold_met || value.state !== 'ready_to_execute')
          fail('Independent owner quorum is not ready for submission');
        await beforeMutation();
        result = await bound.resources.treasury.executeTransfer(value.id, opts);
      } else if (command.kind === 'cancel-operation') {
        if (treasury) fail('Token commands are unavailable in this app');
        if (!bound.session.material.session.roles.includes('tokenize_admin'))
          fail('A Tokenization Administrator must review the cancellation');
        const current = await token(bound, command.tokenId);
        const resource = bound.resources.tokenization;
        const operation = await resource.getOperation(
          current.id,
          command.operationId,
        );
        if (
          operation.id !== command.operationId ||
          operation.customer_token_id !== current.id ||
          operation.chain.ref !== current.chain.ref ||
          operation.status !== 'pending_sign' ||
          !operation.typed_data
        )
          fail('The exact operation must still be waiting for signatures');
        const safe = tokenAdminSafe(current);
        const queue = await resource.safeQueue(safe, {
          chain_id: current.chain_id,
        });
        const entry = queue.operations.find(
          (item) => item.operation_id === operation.id,
        );
        if (
          queue.chain_id !== current.chain_id ||
          queue.safe_address.toLowerCase() !== safe.toLowerCase() ||
          queue.truncated ||
          !entry ||
          entry.customer_token_id !== current.id ||
          entry.kind !== operation.kind ||
          entry.status !== 'pending_sign' ||
          entry.stale ||
          entry.submitted
        )
          fail('Refresh the exact Safe queue before cancelling this operation');
        if (
          [...queue.operations, ...queue.transfers].some(
            (item) => !item.stale && item.safe_nonce > entry.safe_nonce,
          )
        )
          fail(
            'Resolve later Safe reservations before cancelling this operation',
          );
        if (
          entry.kind === 'set_policy' &&
          !queue.unreserved_safe_nonces.some(
            (nonce) => nonce < entry.safe_nonce,
          )
        )
          fail('Sign this registry attachment to keep the token usable');
        await beforeMutation();
        const cancelled = await resource.cancelOperation(
          current.id,
          operation.id,
          opts,
        );
        if (
          cancelled.id !== operation.id ||
          cancelled.customer_token_id !== current.id ||
          cancelled.status !== 'cancelled'
        )
          fail('Read the original operation to verify its cancellation');
        result = cancelled;
      } else {
        if (treasury) fail('Token commands are unavailable in this app');
        const current = await token(bound, command.tokenId);
        const existing = await bound.resources.tokenization.listOperations(
          command.tokenId,
        );
        // The access-registry attachment (`set_policy`) must be signed and confirmed before a mint is built.
        if (command.kind === 'mint') {
          const wire = registryWire(current, existing.data);
          if (!wire.mintAvailable) throw new RegistryWireRequired(wire.state);
        }
        if (
          existing.data.some(
            (operation) =>
              !isTerminal('TokenizationOperationStatus', operation.status),
          )
        )
          fail('Complete or reconcile the existing token operation first');
        await beforeMutation();
        if (command.kind === 'mint')
          result = await bound.resources.tokenization.mint(
            command.tokenId,
            { to: command.to, amount: command.amount },
            opts,
          );
        else if (command.kind === 'allow')
          result = await bound.resources.tokenization.accessListAdd(
            command.tokenId,
            { addresses: command.addresses },
            opts,
          );
        else if (command.kind === 'remove')
          result = await bound.resources.tokenization.accessListRemove(
            command.tokenId,
            { addresses: command.addresses },
            opts,
          );
        else if (command.kind === 'pause')
          result = await bound.resources.tokenization.pause(
            command.tokenId,
            opts,
          );
        else
          result = await bound.resources.tokenization.unpause(
            command.tokenId,
            opts,
          );
      }
      if (isHeldApproval(result))
        return {
          status: 'pending_approval',
          approvalRequestId: result.pending_approval_request_id,
        };
      const v = result as {
        id?: string;
        operation_id?: string;
        state?: string;
        status?: string;
      };
      return {
        resourceId: id.parse(v.id ?? v.operation_id),
        state: z.string().parse(v.state ?? v.status),
      };
    },
  };
}
