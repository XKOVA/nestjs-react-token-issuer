import { createHash, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { statusOutcome, XKOVAClient } from '@xkova/sdk';
import {
  decodeFunctionData,
  encodeFunctionData,
  hashTypedData,
  parseAbi,
} from 'viem';
import {
  holderTransfer,
  holderTransferInput,
  holderTypedData,
  type HolderTransfer,
  type HolderTransferInput,
  type HolderTypedData,
} from '@starter/contracts';
import { parseUnits, formatUnits } from '../payments/amount.js';
import type { HolderSettings } from './config.js';
import type { HolderMemberAuth } from './member-auth.js';

type Member = NonNullable<Awaited<ReturnType<HolderMemberAuth['resolve']>>>;
type Tokenization = XKOVAClient['tokenization'];
type Operation = Awaited<ReturnType<Tokenization['getOperation']>>;
type SelectedToken = Awaited<ReturnType<Tokenization['retrieve']>>;
/** Durable checkpoints commit individually; exclusivity must span every cooperating BFF replica. */
export interface HolderStore<T> {
  put(key: string, value: T): Promise<void>;
  get(key: string): Promise<T | null>;
  replace(key: string, value: T): Promise<void>;
  runExclusive<R>(key: string, work: () => Promise<R>): Promise<R>;
}
/** Work includes server-only retry identities and holder binding, never a provider token or private key. */
export interface HolderWork {
  owner: string;
  config: string;
  input: HolderTransferInput;
  view: HolderTransfer;
  buildKey: string;
  relayKey: string;
  signature?: `0x${string}`; // Previously retained proof. Never used to issue a new relay.
  relayAttempted?: true;
  /** Retain unresolved fences beyond browser/review expiry. Cleanup must not discard ambiguous financial work. */
  expiresAt: number;
}
export interface HolderFence {
  reference: string;
  expiresAt: number;
}
const retention = Date.UTC(9999, 0, 1);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const abi = parseAbi([
  'function transfer(address to, uint256 amount) returns (bool)',
]);
const fail = (message: string): never => {
  throw new ConflictException(message);
};
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Checks semantic fields without rebuilding or changing any signed payload. Full returned data is preserved. */
export function verifyHolderTypedData(
  value: unknown,
  expected: Pick<
    HolderTransfer,
    'from' | 'recipient' | 'amountRaw' | 'tokenAddress'
  >,
  settings: Pick<
    HolderSettings,
    'forwarderAddress' | 'forwarderName' | 'forwarderVersion'
  >,
  now = Date.now(),
): HolderTypedData {
  const data = holderTypedData.parse(value);
  const fields = [
    ['from', 'address'],
    ['to', 'address'],
    ['value', 'uint256'],
    ['gas', 'uint256'],
    ['nonce', 'uint256'],
    ['deadline', 'uint48'],
    ['data', 'bytes'],
  ];
  const domainFields = [
    ['name', 'string'],
    ['version', 'string'],
    ['chainId', 'uint256'],
    ['verifyingContract', 'address'],
  ];
  if (
    JSON.stringify(data.types.ForwardRequest.map((f) => [f.name, f.type])) !==
      JSON.stringify(fields) ||
    (data.types.EIP712Domain &&
      JSON.stringify(data.types.EIP712Domain.map((f) => [f.name, f.type])) !==
        JSON.stringify(domainFields)) ||
    data.domain.chainId !== 43113 ||
    !same(data.domain.verifyingContract, settings.forwarderAddress) ||
    data.domain.name !== settings.forwarderName ||
    data.domain.version !== settings.forwarderVersion ||
    !same(data.message.from, expected.from) ||
    !same(data.message.to, expected.tokenAddress) ||
    data.message.value !== '0' ||
    BigInt(data.message.gas) <= 0n ||
    BigInt(data.message.deadline) >= 1n << 48n
  )
    fail(
      'The returned forward request does not match the reviewed holder, token or forwarder',
    );
  const deadline = Number(data.message.deadline) * 1000;
  if (deadline <= now || deadline > now + 3600_000)
    fail('The forward request deadline is outside the bounded signing window');
  const decoded = decodeFunctionData({
    abi,
    data: data.message.data as `0x${string}`,
  });
  if (
    decoded.functionName !== 'transfer' ||
    !same(decoded.args[0], expected.recipient) ||
    decoded.args[1].toString() !== expected.amountRaw ||
    !same(
      encodeFunctionData({
        abi,
        functionName: 'transfer',
        args: [decoded.args[0], decoded.args[1]],
      }),
      data.message.data,
    )
  )
    fail(
      'The returned transfer calldata differs from the exact recipient or amount',
    );
  return data;
}
/** EIP-712 recovery and hashing use the complete frozen payload, including the forwarder nonce. */
export function holderSigningData(data: HolderTypedData) {
  return {
    ...data,
    domain: {
      ...data.domain,
      verifyingContract: data.domain.verifyingContract as `0x${string}`,
    },
  };
}

/** Exact-token holder transfer engine. It never acquires workforce authority or signs for an institution. */
export class HolderTransfers {
  private readonly fingerprint: string;
  constructor(
    private readonly settings: HolderSettings,
    private readonly tokenization: Pick<
      Tokenization,
      | 'retrieve'
      | 'read'
      | 'buildGaslessTransferRequest'
      | 'relayHostedTransfer'
      | 'getOperation'
    >,
    private readonly works: HolderStore<HolderWork>,
    private readonly fences: HolderStore<HolderFence>,
  ) {
    this.fingerprint = hash([
      settings.apiUrl,
      hash(settings.relayApiKey),
      settings.tenantId,
      settings.workspaceId,
      settings.tokenId,
      settings.chainId,
      settings.chainRef,
      settings.tokenAddress.toLowerCase(),
      settings.forwarderAddress.toLowerCase(),
      settings.forwarderName,
      settings.forwarderVersion,
    ]);
  }
  /** Reads only the selected token; all holder/wallet selectors come from the verified session. */
  async workspace(member: Member, selection = this.token()) {
    const [token, readiness] = await Promise.all([
      selection,
      member.resources.self.walletReadiness(),
    ]);
    const wallet = this.walletFrom(member, readiness.wallets);
    let balanceRaw = '0';
    if (wallet) {
      const response = await this.tokenization.read(this.settings.tokenId, {
        contract: 'token',
        function: 'balanceOf',
        args: JSON.stringify([wallet.address]),
      });
      if (
        response.customer_token_id !== this.settings.tokenId ||
        response.contract !== 'token' ||
        response.function !== 'balanceOf' ||
        !same(response.address, this.settings.tokenAddress) ||
        typeof response.result !== 'string' ||
        !/^(0|[1-9][0-9]{0,77})$/.test(response.result) ||
        BigInt(response.result) >= 1n << 256n
      )
        throw new ConflictException(
          'The selected token balance could not be verified',
        );
      balanceRaw = response.result;
    }
    const fence = await this.fences.get(this.owner(member));
    const currentTransfer = fence
      ? await this.read(member, fence.reference)
      : null;
    return {
      token: {
        id: token.id,
        name: token.name,
        symbol: token.symbol,
        decimals: token.decimals!,
        address: token.token_proxy_address!,
        chainRef: this.settings.chainRef,
        status: token.status,
        accessControl: token.access_control,
      },
      walletStatus: this.chainStatus(readiness, wallet),
      wallet: wallet
        ? {
            id: wallet.id,
            address: wallet.address,
            balanceRaw,
            balance: formatUnits(BigInt(balanceRaw), token.decimals!),
          }
        : null,
      currentTransfer,
    };
  }
  /** Local state that decides whether a new review may be saved for this holder. */
  private async prepareState(reference: string, owner: string) {
    const [existing, fence] = await Promise.all([
      this.works.get(reference),
      this.fences.get(owner),
    ]);
    const previous = fence ? await this.works.get(fence.reference) : null;
    return { existing, fence, previous };
  }
  /**
   * Fence check plus the upstream eligibility reads (token, wallet readiness, balance, pause and access)
   * for a new review against the given local state. Performs no write.
   */
  private async prepareChecks(
    member: Member,
    input: HolderTransferInput,
    state: Awaited<ReturnType<HolderTransfers['prepareState']>>,
  ): Promise<HolderTransfer> {
    if (
      state.fence &&
      (!state.previous || state.previous.view.outcome === 'unresolved')
    )
      fail(
        'Read the existing unresolved holder transfer before preparing another',
      );
    const selection = this.token();
    const workspace = await this.workspace(member, selection);
    if (
      workspace.token.status !== 'active' ||
      workspace.walletStatus !== 'ready' ||
      !workspace.wallet
    )
      throw new ConflictException(
        'The selected token and current holder wallet must be active and ready',
      );
    if (
      same(input.recipient, workspace.wallet.address) ||
      /^0x0{40}$/i.test(input.recipient)
    )
      fail('Choose a distinct nonzero recipient');
    const amountRaw = parseUnits(
      input.amount,
      workspace.token.decimals,
    ).toString();
    if (BigInt(workspace.wallet.balanceRaw) < BigInt(amountRaw))
      fail('The current holder has insufficient selected-token balance');
    await this.requireTransferAvailable(
      await selection,
      workspace.wallet.address,
      input.recipient,
      amountRaw,
    );
    return {
      reference: input.reference,
      tokenId: this.settings.tokenId,
      tokenAddress: this.settings.tokenAddress,
      chainRef: this.settings.chainRef,
      from: workspace.wallet.address,
      recipient: input.recipient,
      amount: input.amount,
      amountRaw,
      symbol: workspace.token.symbol,
      phase: 'prepared',
      operationId: null,
      digest: null,
      typedData: null,
      transactionHash: null,
      expiresAt: new Date(
        Math.min(member.session.applicationExpiresAt, Date.now() + 3600_000),
      ).toISOString(),
      outcome: 'unresolved',
    };
  }
  /**
   * Saves immutable review and stable build/relay keys before any upstream mutation. Changed-input reuse is rejected.
   * Upstream eligibility reads run before the holder fence lock; the lock covers only the local
   * compare-and-write. If the saved state changed meanwhile, the checks run again under the lock.
   */
  async prepare(member: Member, raw: unknown) {
    const input = holderTransferInput.parse(raw),
      owner = this.owner(member);
    const snapshot = await this.prepareState(input.reference, owner);
    const checked = snapshot.existing
      ? undefined
      : await this.prepareChecks(member, input, snapshot);
    return this.fences.runExclusive(owner, async () => {
      const state = await this.prepareState(input.reference, owner);
      const existing = state.existing;
      if (existing) {
        this.owned(member, existing);
        if (JSON.stringify(existing.input) !== JSON.stringify(input))
          fail('The saved reference is bound to different transfer input');
        const current = await this.fences.get(owner);
        if (
          existing.view.outcome === 'unresolved' &&
          current?.reference !== input.reference
        ) {
          if (current)
            fail(
              'Read the current unresolved holder transfer before recovering another review',
            );
          // A crash between review insert and fence insert occurred before any upstream mutation. Restore only this exact saved review.
          await this.fences.put(owner, {
            reference: input.reference,
            expiresAt: retention,
          });
        }
        return existing.view;
      }
      const fence = state.fence;
      // Unchanged local state: reuse the checks made before the lock. Otherwise check again against the latest.
      const view =
        checked && hash(state) === hash(snapshot)
          ? checked
          : await this.prepareChecks(member, input, state);
      await this.works.put(input.reference, {
        owner,
        config: this.fingerprint,
        input,
        view,
        buildKey: randomUUID(),
        relayKey: randomUUID(),
        expiresAt: retention,
      });
      if (fence)
        await this.fences.replace(owner, {
          reference: input.reference,
          expiresAt: retention,
        });
      else
        await this.fences.put(owner, {
          reference: input.reference,
          expiresAt: retention,
        });
      return view;
    });
  }
  /**
   * Explicit build recovery reuses the persisted key; an operation ID already received is read before any new write.
   * Mutation path: the transfer lock is deliberately held across the wallet/token preflight and the gasless
   * build so the `building` checkpoint and its single key are ordered; concurrent builds cannot create two
   * operations. The same applies to `beginHosted` (one signing launch) and `relay` (one relay submission).
   */
  async build(member: Member, reference: string) {
    return this.works.runExclusive(reference, async () => {
      let work = await this.load(member, reference);
      await this.fenced(work);
      if (work.view.operationId) return this.reconcileWork(work);
      if (!['prepared', 'build_unknown', 'building'].includes(work.view.phase))
        fail('The saved transfer is not awaiting a build');
      await this.currentWallet(member, work);
      this.unexpired(work);
      work = await this.save(work, { phase: 'building' });
      try {
        const response = await this.tokenization.buildGaslessTransferRequest(
          this.settings.tokenId,
          {
            from: work.view.from,
            to: work.view.recipient,
            amount: work.view.amountRaw,
          },
          { idempotencyKey: work.buildKey },
        );
        // Record the actual operation identity before further reads or validation can fail.
        if (!/^tkop_[A-Za-z0-9]{22}$/.test(response.operation_id))
          fail('The build returned an invalid operation identity');
        work = await this.save(work, { operationId: response.operation_id });
        const data = verifyHolderTypedData(
          response.forward_request_typed_data,
          work.view,
          this.settings,
        );
        work = await this.save(work, {
          typedData: data,
          digest: hashTypedData(holderSigningData(data)),
          expiresAt: new Date(
            Math.min(
              Date.parse(work.view.expiresAt),
              Number(data.message.deadline) * 1000,
            ),
          ).toISOString(),
        });
        return await this.reconcileWork(work);
      } catch (error) {
        await this.save(work, { phase: 'build_unknown' });
        throw error;
      }
    });
  }
  async hostedStatus(member: Member, reference: string, signal?: AbortSignal) {
    const work = await this.load(member, reference);
    await this.fenced(work);
    if (!work.view.operationId) fail('Build the exact transfer first');
    return member.resources.self.hostedTokenTransferStatus(
      work.view.operationId!,
      this.settings.origin,
      { signal },
    );
  }

  /** The one-use launch stays in memory. The platform binds and retains the review. */
  async beginHosted(member: Member, reference: string, signal?: AbortSignal) {
    return this.works.runExclusive(reference, async () => {
      const work = await this.load(member, reference);
      await this.fenced(work);
      if (
        work.view.phase !== 'ready' ||
        !work.view.operationId ||
        work.signature ||
        work.relayAttempted
      )
        fail('Read the exact saved transfer before opening the signing window');
      this.unexpired(work);
      await this.currentWallet(member, work);
      return member.resources.self.beginHostedTokenTransfer(
        work.view.operationId!,
        this.settings.origin,
        { signal },
      );
    });
  }

  /** Send only the saved operation reference. XKOVA holds and consumes its signature. */
  async relay(member: Member, reference: string) {
    return this.works.runExclusive(reference, async () => {
      let work = await this.load(member, reference);
      if (work.signature || work.relayAttempted)
        return this.reconcileWork(work);
      await this.fenced(work);
      const operationId = work.view.operationId;
      if (
        work.view.phase !== 'ready' ||
        !operationId ||
        !work.view.typedData ||
        !work.view.digest
      )
        return fail('The exact transfer is not ready for holder signing');
      this.unexpired(work);
      const token = await this.currentWallet(member, work);
      await this.requireTransferAvailable(
        token,
        work.view.from,
        work.view.recipient,
        work.view.amountRaw,
      );
      const hosted = await member.resources.self.hostedTokenTransferStatus(
        operationId,
        this.settings.origin,
      );
      if (hosted.status !== 'signed')
        fail('Complete the review in the XKOVA signing window first');
      const before = await this.tokenization.getOperation(
        this.settings.tokenId,
        operationId,
      );
      this.verifyOperation(work, before);
      if (before.status !== 'pending_sign')
        return this.applyOperation(work, before);
      work = { ...work, relayAttempted: true };
      await this.works.replace(reference, work);
      work = await this.save(work, { phase: 'relay_pending' });
      try {
        const result = await this.tokenization.relayHostedTransfer(
          this.settings.tokenId,
          { operation_id: operationId },
          { idempotencyKey: work.relayKey },
        );
        this.verifyOperation(work, result);
        return await this.applyOperation(work, result);
      } catch (error) {
        await this.save(work, { phase: 'relay_unknown' });
        throw error;
      }
    });
  }
  /**
   * Recovery reads the exact known operation. It never repeats a potentially consumed signature or replaces an ambiguous relay.
   * The operation read runs without the transfer lock. When it changes nothing, no lock is taken; otherwise
   * the lock covers the write, and a record changed meanwhile is reconciled again against its latest state.
   */
  async reconcile(member: Member, reference: string) {
    const snapshot = await this.load(member, reference);
    if (!snapshot.view.operationId) return snapshot.view;
    const operation = await this.tokenization.getOperation(
      this.settings.tokenId,
      snapshot.view.operationId,
    );
    if (snapshot.view.typedData || !operation.forward_request_typed_data) {
      this.verifyOperation(snapshot, operation);
      const next = this.applied(snapshot, operation).view;
      if (
        next.phase === snapshot.view.phase &&
        next.outcome === snapshot.view.outcome &&
        next.transactionHash === snapshot.view.transactionHash
      )
        return next;
    }
    return this.works.runExclusive(reference, async () => {
      const latest = await this.load(member, reference);
      return this.reconcileWork(
        latest,
        hash(latest) === hash(snapshot) ? operation : undefined,
      );
    });
  }
  async read(member: Member, reference: string) {
    return holderTransfer.parse((await this.load(member, reference)).view);
  }
  /** Callers hold the transfer lock. A supplied operation was read for exactly this saved state. */
  private async reconcileWork(work: HolderWork, observed?: Operation) {
    if (!work.view.operationId) return work.view;
    const operation =
      observed ??
      (await this.tokenization.getOperation(
        this.settings.tokenId,
        work.view.operationId,
      ));
    if (!work.view.typedData && operation.forward_request_typed_data) {
      const data = verifyHolderTypedData(
        operation.forward_request_typed_data,
        work.view,
        this.settings,
      );
      work = await this.save(work, {
        typedData: data,
        digest: hashTypedData(holderSigningData(data)),
        expiresAt: new Date(
          Math.min(
            Date.parse(work.view.expiresAt),
            Number(data.message.deadline) * 1000,
          ),
        ).toISOString(),
      });
    }
    this.verifyOperation(work, operation);
    return this.applyOperation(work, operation);
  }
  private verifyOperation(work: HolderWork, value: Operation) {
    if (
      value.id !== work.view.operationId ||
      value.customer_token_id !== this.settings.tokenId ||
      value.kind !== 'gasless_relay' ||
      `eip155:${value.chain.ref}` !== this.settings.chainRef ||
      value.chain.kind !== 'evm' ||
      !value.chain.is_testnet ||
      !value.from ||
      !same(value.from, work.view.from) ||
      !value.to ||
      !same(value.to, work.view.recipient) ||
      value.amount !== work.view.amountRaw ||
      !work.view.typedData ||
      hashTypedData(holderSigningData(work.view.typedData)) !==
        work.view.digest ||
      // The API strips the signable after submission. The saved review still
      // binds the digest and the operation must still match every transfer field.
      (value.status === 'pending_sign' && !value.forward_request_typed_data) ||
      (value.forward_request_typed_data !== null &&
        hashTypedData(
          holderSigningData(
            holderTypedData.parse(value.forward_request_typed_data),
          ),
        ) !== work.view.digest)
    )
      fail('The operation response is not the exact saved holder transfer');
    if (
      value.status === 'confirmed' &&
      (!value.tx_hash || !/^0x[0-9a-fA-F]{64}$/.test(value.tx_hash))
    )
      fail('A confirmed operation requires authoritative transaction evidence');
    if (
      work.view.transactionHash &&
      value.tx_hash &&
      !same(work.view.transactionHash, value.tx_hash)
    )
      fail('The operation transaction identity changed');
  }
  /** Pure projection of an authoritative operation onto the saved transfer; performs no write. */
  private applied(work: HolderWork, value: Operation): HolderWork {
    const outcome = statusOutcome('TokenizationOperationStatus', value.status);
    const terminal =
      outcome === 'succeeded'
        ? 'confirmed'
        : outcome === 'failed'
          ? 'failed'
          : null;
    if (work.view.outcome !== 'unresolved' && terminal !== work.view.outcome)
      fail('The terminal operation outcome changed');
    return {
      ...work,
      view: holderTransfer.parse({
        ...work.view,
        phase:
          terminal ??
          (value.status === 'pending_sign'
            ? work.signature || work.relayAttempted
              ? 'relay_unknown'
              : 'ready'
            : 'pending'),
        outcome: terminal ?? 'unresolved',
        transactionHash: value.tx_hash,
      }),
    };
  }
  private async applyOperation(work: HolderWork, value: Operation) {
    const next = this.applied(work, value);
    await this.works.replace(work.input.reference, next);
    return next.view;
  }
  private async token() {
    const value = await this.tokenization.retrieve(this.settings.tokenId);
    if (
      value.id !== this.settings.tokenId ||
      value.chain_id !== this.settings.chainId ||
      `eip155:${value.chain.ref}` !== this.settings.chainRef ||
      value.chain.kind !== 'evm' ||
      !value.chain.is_testnet ||
      value.standard !== 'erc20' ||
      !value.token_proxy_address ||
      !same(value.token_proxy_address, this.settings.tokenAddress) ||
      value.decimals === null ||
      !Number.isInteger(value.decimals) ||
      value.decimals < 0 ||
      value.decimals > 18
    )
      fail('The configured token deployment or sandbox chain changed');
    return value;
  }
  private walletFrom(
    member: Member,
    wallets: Awaited<
      ReturnType<Member['resources']['self']['wallets']>
    >['data'],
  ) {
    if (
      wallets.some(
        (v) =>
          v.account_holder_id !== member.session.accountHolderId ||
          v.tenant_id !== this.settings.tenantId,
      )
    )
      throw new ForbiddenException(
        'The wallet response contains another holder or tenant',
      );
    const selected = wallets.filter(
      (v) =>
        v.state === 'active' &&
        v.custody_model === 'non_custodial' &&
        `eip155:${v.chain.ref}` === this.settings.chainRef &&
        v.chain.kind === 'evm' &&
        v.chain.is_testnet,
    );
    if (selected.length > 1)
      fail('The current holder has an ambiguous canonical wallet');
    return selected[0] ?? null;
  }
  /**
   * Readiness of the selected chain only. Since the per-chain readiness release the aggregate `status`
   * reads `provisioning` while ANY chain's monitoring lags, so a single-chain action gates on its own
   * `chains` entry for the exact selected wallet.
   */
  private chainStatus(
    readiness: Awaited<
      ReturnType<Member['resources']['self']['walletReadiness']>
    >,
    wallet: { id: string } | null,
  ): 'not_registered' | 'provisioning' | 'ready' {
    if (!wallet)
      return readiness.status === 'not_registered'
        ? 'not_registered'
        : 'provisioning';
    return readiness.chains.some(
      (entry) =>
        entry.wallet_id === wallet.id &&
        `eip155:${entry.chain.ref}` === this.settings.chainRef &&
        entry.ready,
    )
      ? 'ready'
      : 'provisioning';
  }
  private async requireTransferAvailable(
    token: SelectedToken,
    from: string,
    recipient: string,
    amountRaw: string,
  ) {
    const readFlag = async (
      contract: 'token' | 'access_registry',
      functionName: 'paused' | 'hasAccess',
      expectedAddress: string,
      args: string[],
    ) => {
      const result = await this.tokenization.read(this.settings.tokenId, {
        contract,
        function: functionName,
        args: JSON.stringify(args),
      });
      if (
        result.customer_token_id !== this.settings.tokenId ||
        result.contract !== contract ||
        result.function !== functionName ||
        !same(result.address, expectedAddress) ||
        typeof result.result !== 'boolean'
      )
        fail('The selected token transfer controls could not be verified');
      return result.result;
    };
    if (await readFlag('token', 'paused', this.settings.tokenAddress, []))
      fail('The selected token is paused on this network');
    const registry = token.access_registry_proxy_address;
    if (!registry) {
      if (token.access_control !== null)
        fail('The selected token access registry is not ready');
      return;
    }
    const data = encodeFunctionData({
      abi,
      functionName: 'transfer',
      args: [recipient as `0x${string}`, BigInt(amountRaw)],
    });
    const [senderAllowed, recipientAllowed] = await Promise.all([
      readFlag('access_registry', 'hasAccess', registry, [from, from, data]),
      readFlag('access_registry', 'hasAccess', registry, [
        recipient,
        from,
        data,
      ]),
    ]);
    if (!senderAllowed || !recipientAllowed)
      fail('The selected token restricts this sender or recipient');
  }
  private async currentWallet(member: Member, work: HolderWork) {
    const [token, readiness] = await Promise.all([
      this.token(),
      member.resources.self.walletReadiness(),
    ]);
    const wallet = this.walletFrom(member, readiness.wallets);
    if (
      token.status !== 'active' ||
      this.chainStatus(readiness, wallet) !== 'ready' ||
      !wallet ||
      !same(wallet.address, work.view.from)
    )
      fail(
        'The current holder wallet or active token no longer matches this review',
      );
    if (
      parseUnits(work.view.amount, token.decimals!).toString() !==
      work.view.amountRaw
    )
      fail('The selected token precision differs from the saved transfer');
    return token;
  }
  private unexpired(work: HolderWork) {
    if (Date.parse(work.view.expiresAt) <= Date.now())
      fail(
        'This review expired; reconcile its existing operation without signing a replacement',
      );
  }
  private async fenced(work: HolderWork) {
    if ((await this.fences.get(work.owner))?.reference !== work.input.reference)
      fail('Restore the exact current holder transfer fence before continuing');
  }
  private owner(member: Member) {
    return hash([
      this.settings.tenantId,
      this.settings.workspaceId,
      member.binding.settings.applicationId,
      member.binding.settings.providerNamespace,
      member.session.accountHolderId,
    ]);
  }
  private owned(member: Member, work: HolderWork) {
    if (work.owner !== this.owner(member))
      throw new NotFoundException('The holder transfer is unavailable');
    if (work.config !== this.fingerprint)
      fail(
        'Restore the reviewed holder configuration before recovering this transfer',
      );
  }
  private async load(member: Member, reference: string) {
    const work = await this.works.get(reference);
    if (!work)
      throw new NotFoundException('The holder transfer is unavailable');
    this.owned(member, work);
    return work;
  }
  private async save(work: HolderWork, patch: Partial<HolderTransfer>) {
    const next = {
      ...work,
      view: holderTransfer.parse({ ...work.view, ...patch }),
    };
    await this.works.replace(work.input.reference, next);
    return next;
  }
}
